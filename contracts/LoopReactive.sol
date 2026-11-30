// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import {Loop} from "./Loop.sol";

interface IReactiveSystem {
    struct CallbackConfiguration {
        uint256 chainId;
        address recipient;
        uint64 gasLimit;
        bytes payload;
    }

    function subscribe(uint256 chainId, address emitter, uint256 topic0, uint256 topic1, uint256 topic2, uint256 topic3) external;
    function requestCallbackV_1_0(CallbackConfiguration calldata config) external;
}

contract LoopReactive {
    struct LogRecord {
        uint256 chainId;
        address contractAddress;
        uint256 topic0;
        uint256 topic1;
        uint256 topic2;
        uint256 topic3;
        bytes data;
        uint256 blockNumber;
        uint256 opCode;
        uint256 blockHash;
        uint256 txHash;
        uint256 logIndex;
    }

    address public constant OMNI_SYSTEM = 0x8888888888888888888888888888888888888888;
    uint256 public constant IGNORE = 0xa65f96fc951c35ead38878e0f0b7a3c744a6f5ccc1476b313353ce31712313ad;
    uint256 public constant SIGNAL_TOPIC = uint256(keccak256("RiskSignal(address,address,uint64,uint64,uint256,uint256,uint256)"));

    IReactiveSystem public immutable system;
    uint256 public immutable originChain;
    address public immutable origin;
    address public immutable destination;
    uint64 public immutable callbackGas;
    address public immutable deployer;
    bool public active;

    event CallbackRequested(uint64 indexed sequence, bytes32 indexed originTx, uint256 originLog, uint256 observedAt);

    event SubscriptionActivated(uint256 indexed chainId, address indexed source);
    error Unauthorized();

    constructor(uint256 chain, address source, address receiver, uint64 gasLimit, address systemAddress) payable {
        if (chain == 0 || source == address(0) || receiver == address(0) || gasLimit == 0) revert Unauthorized();
        deployer = msg.sender;
        originChain = chain;
        origin = source;
        destination = receiver;
        callbackGas = gasLimit;
        system = IReactiveSystem(systemAddress == address(0) ? OMNI_SYSTEM : systemAddress);
    }

    function activate() external {
        if (msg.sender != deployer || active) revert Unauthorized();
        active = true;
        system.subscribe(originChain, origin, SIGNAL_TOPIC, IGNORE, IGNORE, IGNORE);
        emit SubscriptionActivated(originChain, origin);
    }

    receive() external payable {}

    function pay(uint256 amount) external {
        if (msg.sender != address(system)) revert Unauthorized();
        (bool ok,) = payable(msg.sender).call{value: amount}("");
        require(ok, "Payment failed");
    }

    function react(LogRecord calldata record) external {
        if (msg.sender != address(system)) revert Unauthorized();
        if (!active || record.chainId != originChain || record.contractAddress != origin || record.topic0 != SIGNAL_TOPIC) return;
        if (record.topic1 > type(uint160).max || record.topic2 > type(uint160).max || record.topic3 > type(uint64).max) return;
        (uint64 version, uint256 health, uint256 threshold, uint256 timestamp) =
            abi.decode(record.data, (uint64, uint256, uint256, uint256));
        if (health >= threshold) return;
        Loop.Trigger memory trigger = Loop.Trigger(
            address(uint160(record.topic1)), address(uint160(record.topic2)), version, uint64(record.topic3),
            timestamp, bytes32(record.txHash), record.logIndex
        );
        system.requestCallbackV_1_0(IReactiveSystem.CallbackConfiguration(
            originChain, destination, callbackGas, abi.encodeCall(Loop.onRisk, (address(0), trigger))
        ));
        emit CallbackRequested(trigger.sequence, trigger.originTx, trigger.originLog, timestamp);
    }
}
