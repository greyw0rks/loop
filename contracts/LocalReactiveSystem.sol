// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import {IReactiveSystem, LoopReactive} from "./LoopReactive.sol";

/// @notice Local simulation transport. The official callback proxy is used on Base Sepolia.
contract LocalReactiveSystem is IReactiveSystem {
    address public immutable operator = msg.sender;

    event Queued(address indexed sender, address indexed recipient, bytes payload);

    function subscribe(uint256, address, uint256, uint256, uint256, uint256) external {}

    function react(LoopReactive receiver, LoopReactive.LogRecord calldata record) external {
        require(msg.sender == operator, "Local operator only");
        receiver.react(record);
    }

    function requestCallbackV_1_0(CallbackConfiguration calldata config) external {
        emit Queued(msg.sender, config.recipient, config.payload);
    }

    function deliver(address receiver, address sender, bytes memory raw) external {
        require(msg.sender == operator && raw.length >= 36, "Invalid local delivery");
        assembly ("memory-safe") {
            mstore(add(raw, 36), sender)
        }
        (bool ok, bytes memory data) = receiver.call(raw);
        if (!ok) assembly ("memory-safe") { revert(add(data, 32), mload(data)) }
    }
}
