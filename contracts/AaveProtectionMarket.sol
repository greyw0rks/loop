// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IAavePool, IAaveProvider, IAaveOracle, IAaveDebt, IPriceFeed, ILoopMarket} from "./Markets.sol";

interface IAaveProtectionPool is IAavePool {
    function getUserConfiguration(address owner) external view returns (uint256);
    function getUserEMode(address owner) external view returns (uint256);
    function getReserveAddressById(uint16 id) external view returns (address);
    function getConfiguration(address token) external view returns (uint256);
    function supply(address token, uint256 amount, address owner, uint16 referral) external;
}

/// @notice A single WETH-collateral/variable-USDC-debt pair with independent price monitoring.
/// @dev Both actions use the existing Loop settlement interface, where amount means units of asset().
contract AaveProtectionMarket is ILoopMarket, ReentrancyGuard {
    using SafeERC20 for IERC20;

    IAaveProtectionPool public immutable pool;
    IAaveDebt public immutable variableDebt;
    IERC20 public immutable asset;
    IERC20 public immutable debtAsset;
    IERC20 public immutable collateralAsset;
    address public immutable debtFeed;
    address public immutable collateralFeed;
    address public immutable sequencerFeed;
    uint256 public immutable requiredUserConfiguration;
    uint256 public immutable maxOracleAge;
    uint256 public immutable maxPriceDeviationBps;
    bool public immutable topUp;

    event AaveAction(address indexed owner, address indexed reserveAsset, bool indexed topUp, uint256 amount);
    error InvalidMarket();
    error InvalidPosition();

    constructor(
        IAaveProtectionPool pool_, IAaveDebt variableDebt_, IERC20 collateral_,
        uint16 debtId, uint16 collateralId, address debtFeed_, address collateralFeed_, address sequencerFeed_,
        uint256 maxOracleAge_, uint256 maxPriceDeviationBps_, bool topUp_
    ) {
        IERC20 debt = IERC20(variableDebt_.UNDERLYING_ASSET_ADDRESS());
        if (
            debtId >= 128 || collateralId >= 128 || debtId == collateralId ||
            variableDebt_.POOL() != address(pool_) || pool_.getReserveAddressById(debtId) != address(debt) ||
            pool_.getReserveAddressById(collateralId) != address(collateral_) ||
            IERC20Metadata(address(debt)).decimals() != 6 || IERC20Metadata(address(collateral_)).decimals() != 18 ||
            debtFeed_ == collateralFeed_ || debtFeed_.code.length == 0 || collateralFeed_.code.length == 0 || sequencerFeed_.code.length == 0 ||
            IERC20Metadata(debtFeed_).decimals() != 8 || IERC20Metadata(collateralFeed_).decimals() != 8 ||
            maxOracleAge_ == 0 || maxPriceDeviationBps_ == 0 || maxPriceDeviationBps_ > 100
        ) revert InvalidMarket();

        pool = pool_;
        variableDebt = variableDebt_;
        debtAsset = debt;
        collateralAsset = collateral_;
        asset = topUp_ ? collateral_ : debt;
        debtFeed = debtFeed_;
        collateralFeed = collateralFeed_;
        sequencerFeed = sequencerFeed_;
        maxOracleAge = maxOracleAge_;
        maxPriceDeviationBps = maxPriceDeviationBps_;
        topUp = topUp_;
        requiredUserConfiguration = (uint256(1) << (uint256(debtId) * 2))
            | (uint256(1) << (uint256(collateralId) * 2 + 1));
    }

    function position(address owner) public view returns (Position memory) {
        (uint256 collateral,,,,, uint256 health) = pool.getUserAccountData(owner);
        (uint256 debtPrice, uint256 collateralPrice, uint256 timestamp) = _prices(owner);
        return Position(collateral, variableDebt.balanceOf(owner), health, 0, topUp ? collateralPrice : debtPrice, timestamp);
    }

    function quoteRepay(address owner, uint256 target) external view returns (uint256) {
        (uint256 collateral, uint256 debt,, uint256 threshold,, uint256 health) = pool.getUserAccountData(owner);
        if (debt == 0 || threshold == 0 || health >= target) return 0;

        (uint256 debtPrice, uint256 collateralPrice, uint256 timestamp) = _prices(owner);
        if (timestamp == 0) return 0;
        uint256 adjusted = Math.mulDiv(collateral, threshold, 10_000);
        if (topUp) {
            uint256 required = Math.mulDiv(debt, target, 1 ether, Math.Rounding.Ceil);
            if (required <= adjusted) return 0;
            uint256 collateralThreshold = (pool.getConfiguration(address(collateralAsset)) >> 16) & 0xffff;
            if (collateralThreshold == 0) return 0;
            uint256 addedValue = Math.mulDiv(required - adjusted, 10_000, collateralThreshold, Math.Rounding.Ceil);
            return Math.mulDiv(addedValue, 1 ether, collateralPrice, Math.Rounding.Ceil);
        }

        uint256 sustainableDebt = Math.mulDiv(adjusted, 1 ether, target);
        if (sustainableDebt >= debt) return 0;
        return Math.min(variableDebt.balanceOf(owner), Math.mulDiv(debt - sustainableDebt, 1e6, debtPrice, Math.Rounding.Ceil));
    }

    function repay(address owner, uint256 limit) external nonReentrant returns (uint256 used) {
        (,, uint256 timestamp) = _prices(owner);
        if (timestamp == 0 || limit == 0) revert InvalidPosition();

        uint256 before = asset.balanceOf(address(this));
        asset.safeTransferFrom(msg.sender, address(this), limit);
        if (asset.balanceOf(address(this)) != before + limit) revert InvalidPosition();
        asset.forceApprove(address(pool), limit);
        if (topUp) {
            pool.supply(address(asset), limit, owner, 0);
            used = limit;
        } else {
            used = pool.repay(address(asset), limit, 2, owner);
        }
        asset.forceApprove(address(pool), 0);
        if (used == 0 || used > limit) revert InvalidPosition();
        if (used < limit) asset.safeTransfer(msg.sender, limit - used);
        if (asset.balanceOf(address(this)) != before) revert InvalidPosition();
        emit AaveAction(owner, address(asset), topUp, used);
    }

    function _prices(address owner) private view returns (uint256 debtPrice, uint256 collateralPrice, uint256 timestamp) {
        if (pool.getUserEMode(owner) != 0 || pool.getUserConfiguration(owner) != requiredUserConfiguration || !_sequencerReady()) return (0, 0, 0);
        IAaveOracle oracle = IAaveOracle(IAaveProvider(pool.ADDRESSES_PROVIDER()).getPriceOracle());
        debtPrice = oracle.getAssetPrice(address(debtAsset));
        collateralPrice = oracle.getAssetPrice(address(collateralAsset));
        uint256 debtTime = _checkPrice(debtFeed, debtPrice);
        uint256 collateralTime = _checkPrice(collateralFeed, collateralPrice);
        timestamp = Math.min(debtTime, collateralTime);
    }

    function _sequencerReady() private view returns (bool) {
        try IPriceFeed(sequencerFeed).latestRoundData() returns (uint80, int256 status, uint256 startedAt, uint256 updatedAt, uint80) {
            return status == 0 && startedAt != 0 && startedAt <= updatedAt && updatedAt <= block.timestamp
                && block.timestamp - startedAt >= 1 hours;
        } catch {
            return false;
        }
    }

    function _checkPrice(address feed, uint256 aavePrice) private view returns (uint256) {
        if (aavePrice == 0) return 0;
        try IPriceFeed(feed).latestRoundData() returns (uint80 round, int256 answer, uint256, uint256 time, uint80 answered) {
            if (round == 0 || answered < round || answer <= 0 || time == 0 || time > block.timestamp ||
                block.timestamp - time > maxOracleAge) return 0;
            uint256 price = uint256(answer);
            uint256 difference = aavePrice > price ? aavePrice - price : price - aavePrice;
            return difference <= Math.mulDiv(aavePrice, maxPriceDeviationBps, 10_000) ? time : 0;
        } catch {
            return 0;
        }
    }
}
