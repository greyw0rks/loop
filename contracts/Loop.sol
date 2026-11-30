// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {ILoopMarket} from "./Markets.sol";

contract Loop is ReentrancyGuard {
    using SafeERC20 for IERC20;

    enum Status { Ready, Paused, Healthy, NoDebt, StalePrice, Expired, Cooldown, InsufficientReserve, Superseded, Replay, Failed }

    struct Config {
        uint128 trigger;
        uint128 target;
        uint128 maxPerRescue;
        uint128 maxTotal;
        uint128 maxDaily;
        uint128 minimumReserve;
        uint64 cooldown;
        uint64 expiry;
        bool allowPartial;
    }

    struct Policy {
        Config config;
        uint128 spent;
        uint128 spentToday;
        uint64 day;
        uint64 version;
        uint64 lastRescue;
        uint64 lastSignal;
        bool active;
        bool revoked;
    }

    struct Trigger {
        address market;
        address owner;
        uint64 version;
        uint64 sequence;
        uint256 observedAt;
        bytes32 originTx;
        uint256 originLog;
    }

    struct Quote {
        Status status;
        uint256 amount;
        uint256 health;
    }

    address public immutable operator;
    address public immutable callbackProxy;
    address public reactiveSender;
    bool public paused;
    uint256 public immutable signalTTL;
    uint64 public sequence;

    mapping(address => uint256) public marketMaxAge;
    mapping(address => mapping(address => uint256)) public reserves;
    mapping(address => mapping(address => Policy)) private policies;
    mapping(address => mapping(address => bytes32)) private lastRiskState;

    event ReactiveSenderSet(address indexed sender);
    event GlobalPauseChanged(bool paused);
    event MarketRegistered(address indexed market, uint256 priceMaxAge);
    event ProtectionConfigured(address indexed market, address indexed owner, uint64 version, bool active, bool revoked);
    event ReserveChanged(address indexed owner, address indexed asset, uint256 balance);
    event RiskSignal(
        address indexed market, address indexed owner, uint64 indexed sequence,
        uint64 policyVersion, uint256 observedHealth, uint256 userThreshold, uint256 observedAt
    );
    event RescueReceipt(
        address indexed market, address indexed owner, uint64 indexed sequence,
        bytes32 originTx, uint256 originLog, uint64 policyVersion, Status status,
        uint256 healthBefore, uint256 healthAfter, uint256 amount, uint256 reserveAfter, uint256 observedAt
    );

    error Unauthorized();
    error InvalidConfig();
    error InvalidSettlement();

    constructor(address proxy, uint256 ttl) payable {
        if (proxy == address(0) || ttl == 0 || ttl > 1 hours) revert InvalidConfig();
        operator = msg.sender;
        callbackProxy = proxy;
        signalTTL = ttl;
    }

    receive() external payable {}

    function pay(uint256 amount) external nonReentrant {
        if (msg.sender != callbackProxy) revert Unauthorized();
        (bool ok,) = payable(callbackProxy).call{value: amount}("");
        if (!ok) revert InvalidSettlement();
    }

    function setReactiveSender(address sender) external {
        if (msg.sender != operator || reactiveSender != address(0) || sender == address(0)) revert Unauthorized();
        reactiveSender = sender;
        emit ReactiveSenderSet(sender);
    }

    function registerMarket(address market, uint256 priceMaxAge) external {
        if (msg.sender != operator) revert Unauthorized();
        if (market.code.length == 0 || priceMaxAge == 0 || marketMaxAge[market] != 0) revert InvalidConfig();
        marketMaxAge[market] = priceMaxAge;
        emit MarketRegistered(market, priceMaxAge);
    }

    function setPaused(bool value) external {
        if (msg.sender != operator) revert Unauthorized();
        paused = value;
        emit GlobalPauseChanged(value);
    }

    function policy(address market, address owner) external view returns (Policy memory) {
        return policies[market][owner];
    }

    function configure(address market, Config calldata config) external {
        if (
            marketMaxAge[market] == 0 || config.trigger <= 1 ether || config.target <= config.trigger ||
            config.target > 10 ether || config.maxPerRescue == 0 || config.maxPerRescue > config.maxTotal ||
            config.maxDaily < config.maxPerRescue || config.maxDaily > config.maxTotal || config.expiry <= block.timestamp
        ) revert InvalidConfig();
        Policy storage current = policies[market][msg.sender];
        if (current.revoked) {
            current.spent = 0;
            current.spentToday = 0;
            current.lastRescue = 0;
        }
        current.config = config;
        current.active = true;
        current.revoked = false;
        _advance(market, current);
    }

    function setActive(address market, bool active) external {
        Policy storage current = policies[market][msg.sender];
        if (current.version == 0 || current.revoked || (active && current.config.expiry <= block.timestamp)) revert InvalidConfig();
        current.active = active;
        _advance(market, current);
    }

    function revoke(address market) external {
        Policy storage current = policies[market][msg.sender];
        if (current.version == 0 || current.revoked) revert InvalidConfig();
        current.active = false;
        current.revoked = true;
        _advance(market, current);
    }

    function deposit(IERC20 asset, uint256 amount) external nonReentrant {
        if (amount == 0) revert InvalidConfig();
        uint256 before = asset.balanceOf(address(this));
        asset.safeTransferFrom(msg.sender, address(this), amount);
        if (asset.balanceOf(address(this)) != before + amount) revert InvalidSettlement();
        uint256 balance = reserves[msg.sender][address(asset)] += amount;
        emit ReserveChanged(msg.sender, address(asset), balance);
    }

    function withdraw(IERC20 asset, uint256 amount) external nonReentrant {
        if (amount == 0) revert InvalidConfig();
        uint256 balance = reserves[msg.sender][address(asset)] -= amount;
        asset.safeTransfer(msg.sender, amount);
        emit ReserveChanged(msg.sender, address(asset), balance);
    }

    /// @notice Permissionless snapshot for external markets. The callback independently revalidates the position.
    function signal(address market, address owner) external {
        Policy storage current = policies[market][owner];
        if (
            paused || !current.active || block.timestamp >= current.config.expiry ||
            marketMaxAge[market] == 0
        ) return;
        ILoopMarket.Position memory state = ILoopMarket(market).position(owner);
        if (state.debt == 0 || state.health >= current.config.trigger) {
            delete lastRiskState[market][owner];
            return;
        }
        if (!_fresh(state.priceUpdatedAt, marketMaxAge[market])) return;

        bytes32 fingerprint = keccak256(abi.encode(
            current.version, state.health, state.debt, state.price,
            reserves[owner][address(ILoopMarket(market).asset())]
        ));
        if (lastRiskState[market][owner] == fingerprint) return;
        lastRiskState[market][owner] = fingerprint;
        emit RiskSignal(market, owner, ++sequence, current.version, state.health, current.config.trigger, block.timestamp);
    }

    function preview(address market, address owner) public view returns (Quote memory quote) {
        Policy storage current = policies[market][owner];
        if (paused || !current.active) return Quote(Status.Paused, 0, 0);
        if (block.timestamp >= current.config.expiry) return Quote(Status.Expired, 0, 0);

        ILoopMarket adapter = ILoopMarket(market);
        ILoopMarket.Position memory state = adapter.position(owner);
        if (state.debt == 0) return Quote(Status.NoDebt, 0, state.health);
        if (!_fresh(state.priceUpdatedAt, marketMaxAge[market])) return Quote(Status.StalePrice, 0, state.health);
        if (state.health >= current.config.trigger) return Quote(Status.Healthy, 0, state.health);
        if (
            current.lastRescue != 0 && block.timestamp < uint256(current.lastRescue) + current.config.cooldown
        ) return Quote(Status.Cooldown, 0, state.health);

        uint256 budget = _budget(current, reserves[owner][address(adapter.asset())]);
        uint256 required = adapter.quoteRepay(owner, current.config.target);
        if (required == 0 || budget == 0 || (required > budget && !current.config.allowPartial)) {
            return Quote(Status.InsufficientReserve, 0, state.health);
        }
        return Quote(Status.Ready, Math.min(required, budget), state.health);
    }

    function onRisk(address sender, Trigger calldata trigger) external nonReentrant {
        if (msg.sender != callbackProxy || sender != reactiveSender || sender == address(0)) revert Unauthorized();
        Policy storage current = policies[trigger.market][trigger.owner];
        if (marketMaxAge[trigger.market] == 0) revert InvalidConfig();

        Status status;
        if (current.version != trigger.version || current.version == 0) {
            status = Status.Superseded;
        } else if (trigger.sequence == 0 || trigger.sequence <= current.lastSignal) {
            status = Status.Replay;
        } else {
            current.lastSignal = trigger.sequence;
            if (_fresh(trigger.observedAt, signalTTL)) {
                _attempt(trigger, current);
                return;
            }
            status = Status.Expired;
        }
        _receipt(trigger, status, 0, 0, 0);
    }

    function executeNow(address market) external nonReentrant {
        Policy storage current = policies[market][msg.sender];
        if (current.version == 0) revert InvalidConfig();
        _attempt(Trigger(market, msg.sender, current.version, 0, block.timestamp, bytes32(0), 0), current);
    }

    function settle(ILoopMarket market, address owner, uint256 amount, uint256 beforeHealth, uint256 target)
        external returns (uint256 paid, uint256 health)
    {
        if (msg.sender != address(this)) revert Unauthorized();
        IERC20 asset = market.asset();
        uint256 beforeBalance = asset.balanceOf(address(this));
        asset.forceApprove(address(market), amount);
        paid = market.repay(owner, amount);
        asset.forceApprove(address(market), 0);
        health = market.position(owner).health;
        if (paid == 0 || paid > amount || beforeBalance != asset.balanceOf(address(this)) + paid ||
            health <= beforeHealth || health < target) revert InvalidSettlement();
    }

    function _attempt(Trigger memory trigger, Policy storage current) private {
        Quote memory quote;
        try this.preview(trigger.market, trigger.owner) returns (Quote memory result) {
            quote = result;
        } catch {
            _receipt(trigger, Status.Failed, 0, 0, 0);
            return;
        }
        if (quote.status != Status.Ready) {
            _receipt(trigger, quote.status, quote.health, quote.health, 0);
            return;
        }
        ILoopMarket market = ILoopMarket(trigger.market);
        uint256 target = current.config.allowPartial ? 0 : current.config.target;
        try this.settle(market, trigger.owner, quote.amount, quote.health, target) returns (uint256 paid, uint256 health) {
            uint256 day = block.timestamp / 1 days;
            if (current.day != day) {
                current.day = uint64(day);
                current.spentToday = 0;
            }
            current.spent += uint128(paid);
            current.spentToday += uint128(paid);
            current.lastRescue = uint64(block.timestamp);
            address asset = address(market.asset());
            uint256 balance = reserves[trigger.owner][asset] -= paid;
            emit ReserveChanged(trigger.owner, asset, balance);
            _receipt(trigger, Status.Ready, quote.health, health, paid);
        } catch {
            _receipt(trigger, Status.Failed, quote.health, quote.health, 0);
        }
    }

    function _receipt(Trigger memory trigger, Status status, uint256 beforeHealth, uint256 afterHealth, uint256 amount) private {
        uint256 balance = reserves[trigger.owner][address(ILoopMarket(trigger.market).asset())];
        emit RescueReceipt(
            trigger.market, trigger.owner, trigger.sequence, trigger.originTx, trigger.originLog, trigger.version,
            status, beforeHealth, afterHealth, amount, balance, trigger.observedAt
        );
    }

    function _budget(Policy storage current, uint256 reserve) private view returns (uint256) {
        Config storage config = current.config;
        uint256 dailySpent = current.day == block.timestamp / 1 days ? current.spentToday : 0;
        if (reserve <= config.minimumReserve || current.spent >= config.maxTotal || dailySpent >= config.maxDaily) return 0;
        return Math.min(
            Math.min(reserve - config.minimumReserve, config.maxPerRescue),
            Math.min(config.maxTotal - current.spent, config.maxDaily - dailySpent)
        );
    }

    function _advance(address market, Policy storage current) private {
        ++current.version;
        emit ProtectionConfigured(market, msg.sender, current.version, current.active, current.revoked);
    }

    function _fresh(uint256 timestamp, uint256 age) private view returns (bool) {
        return timestamp != 0 && timestamp <= block.timestamp && block.timestamp - timestamp <= age;
    }
}
