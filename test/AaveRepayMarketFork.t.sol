// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import {AaveRepayMarket, IAavePool, IAaveDebt, ILoopMarket} from "../contracts/Markets.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

interface VmAave {
    function createSelectFork(string calldata endpoint, uint256 blockNumber) external returns (uint256);
    function envOr(string calldata name, string calldata fallbackValue) external returns (string memory);
    function envOr(string calldata name, uint256 fallbackValue) external returns (uint256);
    function skip(bool condition) external;
    function deal(address account, uint256 balance) external;
    function startPrank(address sender) external;
    function stopPrank() external;
}

interface IAaveBorrowPool is IAavePool {
    function supply(address asset, uint256 amount, address owner, uint16 referralCode) external;
    function borrow(address asset, uint256 amount, uint256 rateMode, uint16 referralCode, address owner) external;
}

interface IWeth is IERC20 {
    function deposit() external payable;
}

contract AaveRepayMarketForkTest {
    VmAave private constant VM = VmAave(address(uint160(uint256(keccak256("hevm cheat code")))));

    // Aave Address Book, AaveV3Base. The test never broadcasts.
    IAaveBorrowPool private constant POOL = IAaveBorrowPool(0xA238Dd80C259a72e81d7e4664a9801593F98d1c5);
    IAaveDebt private constant VARIABLE_USDC = IAaveDebt(0x59dca05b6c26dbd64b5381374aAaC5CD05644C28);
    IERC20 private constant USDC = IERC20(0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913);
    IWeth private constant WETH = IWeth(0x4200000000000000000000000000000000000006);
    address private constant BORROWER = address(0x1000A11);
    address private constant PAYER = address(0x2000A11);

    function testBaseAaveQuoteAndRepayment() public {
        string memory rpc = VM.envOr("LOOP_AAVE_FORK_RPC", string(""));
        uint256 height = VM.envOr("LOOP_AAVE_FORK_BLOCK", uint256(0));
        bool configured = bytes(rpc).length != 0 && height != 0;
        VM.skip(!configured);
        if (!configured) return;

        VM.createSelectFork(rpc, height);
        require(block.chainid == 8453, "Expected Base chain");
        AaveRepayMarket market = new AaveRepayMarket(POOL, VARIABLE_USDC, 6);
        require(address(market.asset()) == address(USDC), "Unexpected underlying");

        VM.deal(BORROWER, 2 ether);
        VM.startPrank(BORROWER);
        WETH.deposit{value: 2 ether}();
        WETH.approve(address(POOL), 2 ether);
        POOL.supply(address(WETH), 2 ether, BORROWER, 0);
        POOL.borrow(address(USDC), 500e6, 2, 0, BORROWER);
        USDC.transfer(PAYER, 500e6);
        VM.stopPrank();

        ILoopMarket.Position memory before = market.position(BORROWER);
        require(before.debt >= 500e6 && before.health > 1 ether, "Unexpected borrow state");
        uint256 target = before.health * 11 / 10;
        uint256 limit = market.quoteRepay(BORROWER, target);
        require(limit > 0 && limit < 500e6, "Unusable quote");

        VM.startPrank(PAYER);
        USDC.approve(address(market), limit);
        uint256 paid = market.repay(BORROWER, limit);
        VM.stopPrank();

        ILoopMarket.Position memory afterRepayment = market.position(BORROWER);
        require(paid == limit && afterRepayment.debt < before.debt, "Debt not repaid through the pool");
        require(afterRepayment.health >= target, "Health target not restored");
        require(USDC.balanceOf(PAYER) == 500e6 - paid, "Incorrect payer debit");
        require(USDC.allowance(address(market), address(POOL)) == 0, "Pool allowance not reset");
        require(USDC.balanceOf(address(market)) == 0, "Leftover adapter funds");
    }
}
