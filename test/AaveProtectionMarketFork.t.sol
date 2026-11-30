// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import {VmAave, IAaveBorrowPool, IWeth} from "./AaveRepayMarketFork.t.sol";
import {AaveProtectionMarket, IAaveProtectionPool} from "../contracts/AaveProtectionMarket.sol";
import {IAaveProvider, IAaveOracle, IAaveDebt} from "../contracts/Markets.sol";
import {Loop} from "../contracts/Loop.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

contract ForkFeed {
    int256 private price;
    uint256 private timestamp;
    uint8 public constant decimals = 8;

    constructor(uint256 price_) {
        price = int256(price_);
        timestamp = block.timestamp;
    }

    function setStatus(uint256 value, uint256 time) external {
        price = int256(value);
        timestamp = time;
    }

    function stale() external {
        timestamp = 1;
    }

    function latestRoundData() external view returns (uint80, int256, uint256, uint256, uint80) {
        return (1, price, timestamp, timestamp, 1);
    }
}

contract AaveProtectionMarketForkTest {
    VmAave private constant VM = VmAave(address(uint160(uint256(keccak256("hevm cheat code")))));
    IAaveProtectionPool private constant POOL = IAaveProtectionPool(0xA238Dd80C259a72e81d7e4664a9801593F98d1c5);
    IAaveDebt private constant VARIABLE_USDC = IAaveDebt(0x59dca05b6c26dbd64b5381374aAaC5CD05644C28);
    IERC20 private constant USDC = IERC20(0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913);
    IWeth private constant WETH = IWeth(0x4200000000000000000000000000000000000006);
    address private constant BORROWER = address(0x1000A12);

    function testBaseLoopTopUpAndRepayWhenFeedsFresh() public {
        string memory rpc = VM.envOr("LOOP_AAVE_FORK_RPC", string(""));
        uint256 height = VM.envOr("LOOP_AAVE_FORK_BLOCK", uint256(0));
        bool configured = bytes(rpc).length != 0 && height != 0;
        VM.skip(!configured);
        if (!configured) return;
        VM.createSelectFork(rpc, height);
        require(block.chainid == 8453, "Expected Base chain");

        IAaveOracle oracle = IAaveOracle(IAaveProvider(POOL.ADDRESSES_PROVIDER()).getPriceOracle());
        ForkFeed debtFeed = new ForkFeed(oracle.getAssetPrice(address(USDC)));
        ForkFeed sequencerFeed = new ForkFeed(0);
        sequencerFeed.setStatus(0, block.timestamp - 1 hours);
        address wethFeed = oracle.getSourceOfAsset(address(WETH));
        uint16 usdcId = _id(address(USDC));
        uint16 wethId = _id(address(WETH));
        AaveProtectionMarket[] memory markets = new AaveProtectionMarket[](2);
        markets[0] = new AaveProtectionMarket(POOL, VARIABLE_USDC, IERC20(address(WETH)), usdcId, wethId, address(debtFeed), wethFeed, address(sequencerFeed), 1 days, 50, true);
        markets[1] = new AaveProtectionMarket(POOL, VARIABLE_USDC, IERC20(address(WETH)), usdcId, wethId, address(debtFeed), wethFeed, address(sequencerFeed), 1 days, 50, false);
        Loop loop = new Loop(address(this), 120);
        loop.registerMarket(address(markets[0]), 1 days);
        loop.registerMarket(address(markets[1]), 1 days);

        VM.deal(BORROWER, 3 ether);
        VM.startPrank(BORROWER);
        WETH.deposit{value: 3 ether}();
        WETH.approve(address(POOL), 2 ether);
        POOL.supply(address(WETH), 2 ether, BORROWER, 0);
        IAaveBorrowPool(address(POOL)).borrow(address(USDC), 500e6, 2, 0, BORROWER);
        for (uint256 i; i < markets.length; ++i) {
            AaveProtectionMarket market = markets[i];
            uint256 before = market.position(BORROWER).health;
            uint128 target = uint128(before + 0.2 ether);
            uint128 trigger = uint128(before + 0.1 ether);
            uint128 amount = uint128(market.quoteRepay(BORROWER, target));
            require(amount != 0, "No quote for strategy");
            IERC20 token = market.asset();
            token.approve(address(loop), amount + 1);
            loop.deposit(token, amount + 1);
            loop.configure(address(market), Loop.Config(trigger, target, amount, amount, amount, 0, 0, uint64(block.timestamp + 1 hours), false));
            uint256 beforeDebt = VARIABLE_USDC.balanceOf(BORROWER);
            loop.executeNow(address(market));
            require(market.position(BORROWER).health >= target, "No health improvement");
            require(token.allowance(address(market), address(POOL)) == 0, "Outstanding allowance");
            require(loop.reserves(BORROWER, address(token)) == 1, "Wrong reserve debit");
            uint256 afterDebt = VARIABLE_USDC.balanceOf(BORROWER);
            require(i == 0 ? afterDebt == beforeDebt : afterDebt < beforeDebt, "Wrong strategy executed");
        }

        sequencerFeed.setStatus(1, block.timestamp - 1 hours);
        require(loop.preview(address(markets[0]), BORROWER).status == Loop.Status.StalePrice, "Sequencer outage accepted");
        sequencerFeed.setStatus(0, block.timestamp - 1 hours);
        debtFeed.stale();
        Loop.Quote memory status = loop.preview(address(markets[0]), BORROWER);
        require(status.status == Loop.Status.StalePrice, "Stale debt feed accepted");
        VM.stopPrank();
    }

    function _id(address token) private view returns (uint16) {
        for (uint16 i; i < 128; ++i) {
            if (POOL.getReserveAddressById(i) == token) return i;
        }
        revert("Market absent");
    }
}
