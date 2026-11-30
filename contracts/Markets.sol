// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import {ERC20, IERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

interface ILoopMarket {
    struct Position {
        uint256 collateral;
        uint256 debt;
        uint256 health;
        uint256 adjustedCollateral;
        uint256 price;
        uint256 priceUpdatedAt;
    }

    function asset() external view returns (IERC20);
    function position(address owner) external view returns (Position memory);
    function quoteRepay(address owner, uint256 target) external view returns (uint256);
    function repay(address owner, uint256 amount) external returns (uint256);
}

contract DemoUSD is ERC20 {
    mapping(address => bool) public faucetUsed;

    constructor() ERC20("Loop Demo USD", "dUSD") {}

    function faucet() external {
        require(!faucetUsed[msg.sender], "Faucet already used");
        faucetUsed[msg.sender] = true;
        _mint(msg.sender, 10_000 ether);
    }
}

interface ILoopSignal {
    function signal(address market, address owner) external;
}

contract DemoMarket is ILoopMarket, ReentrancyGuard {
    using SafeERC20 for IERC20;

    IERC20 public immutable asset;
    address private immutable operator = msg.sender;
    ILoopSignal public signalDestination;
    uint256 public constant BASE_PRICE = 2_000 ether;
    uint256 public constant LIQUIDATION_THRESHOLD = 0.8 ether;

    struct Loan {
        uint128 collateral;
        uint128 debt;
        uint128 price;
        uint64 updatedAt;
    }

    mapping(address => Loan) private loans;

    event MarketUpdated(address indexed owner, uint256 health, uint256 price, uint256 timestamp);
    event Repayment(address indexed owner, uint256 amount, uint256 debtRemaining);

    constructor(IERC20 token) {
        asset = token;
    }

    function setSignalDestination(ILoopSignal receiver) external {
        require(msg.sender == operator && address(signalDestination) == address(0), "Invalid receiver");
        signalDestination = receiver;
    }

    function open() external {
        require(loans[msg.sender].collateral == 0, "Position already exists");
        loans[msg.sender] = Loan(5 ether, 5_000 ether, uint128(BASE_PRICE), uint64(block.timestamp));
        _signal(msg.sender);
    }

    function setPrice(uint128 price) external {
        Loan storage loan = loans[msg.sender];
        require(loan.collateral != 0 && price > 0 && price <= 100_000 ether, "Invalid scenario");
        loan.price = price;
        loan.updatedAt = uint64(block.timestamp);
        _signal(msg.sender);
    }

    function position(address owner) public view returns (Position memory result) {
        Loan storage loan = loans[owner];
        uint256 value = Math.mulDiv(loan.collateral, loan.price, 1 ether);
        uint256 adjusted = Math.mulDiv(value, LIQUIDATION_THRESHOLD, 1 ether);
        uint256 health = loan.debt == 0 ? type(uint256).max : Math.mulDiv(adjusted, 1 ether, loan.debt);
        return Position(loan.collateral, loan.debt, health, adjusted, loan.price, loan.updatedAt);
    }

    function quoteRepay(address owner, uint256 target) external view returns (uint256) {
        Position memory current = position(owner);
        uint256 sustainableDebt = Math.mulDiv(current.adjustedCollateral, 1 ether, target);
        return current.debt > sustainableDebt ? current.debt - sustainableDebt : 0;
    }

    function repay(address owner, uint256 amount) external nonReentrant returns (uint256) {
        Loan storage loan = loans[owner];
        uint256 paid = Math.min(loan.debt, amount);
        require(paid > 0, "No debt");
        loan.debt -= uint128(paid);
        asset.safeTransferFrom(msg.sender, address(this), paid);
        emit Repayment(owner, paid, loan.debt);
        return paid;
    }

    function _signal(address owner) private {
        Position memory current = position(owner);
        emit MarketUpdated(owner, current.health, current.price, block.timestamp);
        if (address(signalDestination) != address(0)) signalDestination.signal(address(this), owner);
    }
}

interface IAavePool {
    function ADDRESSES_PROVIDER() external view returns (address);
    function getUserAccountData(address user) external view returns (uint256, uint256, uint256, uint256, uint256, uint256);
    function repay(address asset, uint256 amount, uint256 rateMode, address borrower) external returns (uint256);
}

interface IAaveProvider {
    function getPriceOracle() external view returns (address);
}

interface IAaveOracle {
    function getAssetPrice(address asset) external view returns (uint256);
    function getSourceOfAsset(address asset) external view returns (address);
}

interface IAaveDebt is IERC20 {
    function UNDERLYING_ASSET_ADDRESS() external view returns (address);
    function POOL() external view returns (address);
}

interface IPriceFeed {
    function latestRoundData() external view returns (uint80, int256, uint256, uint256, uint80);
}

/// @notice One approved Aave V3 variable-debt reserve. The configured feed must be the oracle asset source.
contract AaveRepayMarket is ILoopMarket, ReentrancyGuard {
    using SafeERC20 for IERC20;

    IERC20 public immutable asset;
    IAavePool public immutable pool;
    IAaveDebt public immutable variableDebt;
    uint256 public immutable unit;

    constructor(IAavePool aave, IAaveDebt debtToken, uint8 decimals) {
        require(debtToken.POOL() == address(aave) && decimals <= 18, "Invalid reserve");
        pool = aave;
        variableDebt = debtToken;
        asset = IERC20(debtToken.UNDERLYING_ASSET_ADDRESS());
        (bool valid, bytes memory value) = address(asset).staticcall(abi.encodeWithSignature("decimals()"));
        require(valid && abi.decode(value, (uint8)) == decimals, "Invalid decimals");
        unit = 10 ** decimals;
    }

    function position(address owner) public view returns (Position memory) {
        (uint256 collateral,,,,, uint256 health) = pool.getUserAccountData(owner);
        (uint256 price, uint256 updatedAt) = _price();
        return Position(collateral, variableDebt.balanceOf(owner), health, 0, price, updatedAt);
    }

    function quoteRepay(address owner, uint256 target) external view returns (uint256) {
        (uint256 collateral, uint256 totalDebtBase,, uint256 threshold,, uint256 health) = pool.getUserAccountData(owner);
        if (health >= target || totalDebtBase == 0) return 0;
        (uint256 price,) = _price();
        if (price == 0) return 0;
        uint256 adjusted = Math.mulDiv(collateral, threshold, 10_000);
        uint256 sustainableDebt = Math.mulDiv(adjusted, 1 ether, target);
        if (sustainableDebt >= totalDebtBase) return 0;
        return Math.min(variableDebt.balanceOf(owner), Math.mulDiv(totalDebtBase - sustainableDebt, unit, price, Math.Rounding.Ceil));
    }

    function repay(address owner, uint256 limit) external nonReentrant returns (uint256 used) {
        asset.safeTransferFrom(msg.sender, address(this), limit);
        asset.forceApprove(address(pool), limit);
        used = pool.repay(address(asset), limit, 2, owner);
        asset.forceApprove(address(pool), 0);
        if (used < limit) asset.safeTransfer(msg.sender, limit - used);
    }

    function _price() private view returns (uint256 price, uint256 updatedAt) {
        IAaveOracle oracle = IAaveOracle(IAaveProvider(pool.ADDRESSES_PROVIDER()).getPriceOracle());
        price = oracle.getAssetPrice(address(asset));
        address source = oracle.getSourceOfAsset(address(asset));
        try IPriceFeed(source).latestRoundData() returns (uint80, int256 answer, uint256, uint256 timestamp, uint80) {
            if (answer > 0 && uint256(answer) == price) updatedAt = timestamp;
        } catch {}
    }
}
