// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import {Loop} from "../contracts/Loop.sol";
import {DemoUSD, DemoMarket, ILoopSignal} from "../contracts/Markets.sol";

interface Vm {
    function prank(address) external;
    function startPrank(address) external;
    function stopPrank() external;
    function warp(uint256) external;
    function expectRevert(bytes4) external;
}

contract LoopTest {
    Vm constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));
    address constant BORROWER = address(0xB0B);
    address constant PROXY = address(0xCA11);
    address constant REACTIVE = address(0x1234);
    DemoUSD usd;
    DemoMarket market;
    Loop loop;

    function setUp() public {
        vm.warp(172_801);
        usd = new DemoUSD();
        market = new DemoMarket(usd);
        loop = new Loop(PROXY, 120);
        loop.registerMarket(address(market), 1 days);
        loop.setReactiveSender(REACTIVE);
        market.setSignalDestination(ILoopSignal(address(loop)));

        vm.startPrank(BORROWER);
        market.open();
        usd.faucet();
        usd.approve(address(loop), 2500 ether);
        loop.deposit(usd, 2500 ether);
        loop.configure(address(market), _config(false));
        vm.stopPrank();
    }

    function testRepaysAndAccountsOnlyOnce() external {
        Loop.Trigger memory signal = _risk(1500 ether);
        _deliver(signal);
        require(market.position(BORROWER).debt == 4000 ether, "Expected 1000 dUSD repayment");
        require(market.position(BORROWER).health == 1.5 ether, "Incorrect post-rescue health");
        require(loop.reserves(BORROWER, address(usd)) == 1500 ether, "Unexpected reserve debit");
        _deliver(signal);
        require(loop.policy(address(market), BORROWER).spent == 1000 ether, "Replay spent twice");
        require(usd.allowance(address(loop), address(market)) == 0, "Allowance remained open");
    }

    function testProxyAndReactiveSenderBothRequired() external {
        Loop.Trigger memory signal = _risk(1500 ether);
        vm.expectRevert(Loop.Unauthorized.selector);
        loop.onRisk(REACTIVE, signal);
        vm.prank(PROXY);
        vm.expectRevert(Loop.Unauthorized.selector);
        loop.onRisk(address(0x99), signal);
    }

    function testSupersededAndExpiredSignalsCannotSpend() external {
        Loop.Trigger memory signal = _risk(1500 ether);
        vm.prank(BORROWER);
        loop.setActive(address(market), false);
        vm.prank(BORROWER);
        loop.setActive(address(market), true);
        _deliver(signal);
        _assertUnspent();

        signal = _risk(1500 ether);
        vm.warp(block.timestamp + 121);
        _deliver(signal);
        _assertUnspent();
    }

    function testRecoveredPositionSkipsCallback() external {
        Loop.Trigger memory signal = _risk(1500 ether);
        vm.prank(BORROWER);
        market.setPrice(2000 ether);
        _deliver(signal);
        _assertUnspent();
    }

    function testRevocationAndWithdrawDoNotNeedOperator() external {
        Loop.Trigger memory signal = _risk(1500 ether);
        vm.startPrank(BORROWER);
        loop.revoke(address(market));
        loop.withdraw(usd, 2500 ether);
        vm.stopPrank();
        _deliver(signal);
        require(market.position(BORROWER).debt == 5000 ether, "Callback after revocation paid");
        require(usd.balanceOf(BORROWER) == 10_000 ether, "Borrower could not recover deposit");
    }

    function testPartialRepaymentRequiresConsent() external {
        Loop.Trigger memory signal = _risk(1000 ether);
        _deliver(signal);
        _assertUnspent();
        vm.prank(BORROWER);
        loop.configure(address(market), _config(true));
        _deliver(_risk(1000 ether));
        require(loop.policy(address(market), BORROWER).spent == 1250 ether, "Per-rescue cap failed");
        require(market.position(BORROWER).health < 1.5 ether, "Unexpected target");
    }

    function testCooldownDailyCapAndRetainedBalance() external {
        vm.prank(BORROWER);
        loop.configure(address(market), _config(true));
        _deliver(_risk(1000 ether));
        _deliver(_risk(800 ether));
        require(loop.policy(address(market), BORROWER).spent == 1250 ether, "Cooldown failed");
        vm.warp(block.timestamp + 16);
        _deliver(_risk(700 ether));
        require(loop.policy(address(market), BORROWER).spent == 1500 ether, "Daily cap failed");
        vm.warp(block.timestamp + 1 days);
        _deliver(_risk(650 ether));
        require(loop.reserves(BORROWER, address(usd)) == 500 ether, "Retained balance failed");
    }

    function testOutOfOrderSignalCannotSpendAfterLatestSignal() external {
        Loop.Trigger memory oldSignal = _risk(1500 ether);
        Loop.Trigger memory newerSignal = _risk(1000 ether);
        _deliver(newerSignal);
        _deliver(oldSignal);
        _assertUnspent();
    }

    function testStaleOracleIsNotExecutable() external {
        _risk(1500 ether);
        vm.warp(block.timestamp + 1 days + 1);
        vm.prank(BORROWER);
        loop.executeNow(address(market));
        _assertUnspent();
    }

    function _risk(uint128 price) private returns (Loop.Trigger memory) {
        vm.prank(BORROWER);
        market.setPrice(price);
        return Loop.Trigger(address(market), BORROWER, loop.policy(address(market), BORROWER).version, loop.sequence(),
            block.timestamp, keccak256(abi.encode(loop.sequence())), 0);
    }

    function _deliver(Loop.Trigger memory signal) private {
        vm.prank(PROXY);
        loop.onRisk(REACTIVE, signal);
    }

    function _assertUnspent() private view {
        require(loop.reserves(BORROWER, address(usd)) == 2500 ether, "Reserve spent");
        require(market.position(BORROWER).debt == 5000 ether, "Debt changed");
    }

    function _config(bool partialAllowed) private view returns (Loop.Config memory) {
        return Loop.Config(1.25 ether, 1.5 ether, 1250 ether, 2500 ether, 1500 ether, 500 ether, 15,
            uint64(block.timestamp + 7 days), partialAllowed);
    }
}
