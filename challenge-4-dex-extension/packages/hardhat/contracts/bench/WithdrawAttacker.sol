// SPDX-License-Identifier: MIT
pragma solidity 0.8.20;

import "@openzeppelin/contracts/token/ERC20/IERC20.sol";

/// @notice FOR TESTS ONLY. Adds liquidity, then calls the pool's withdraw function again every time it is paid.
contract WithdrawAttacker {
    address private immutable pool;
    bytes private payload;
    uint256 private repeats;
    uint256 public reentries;

    constructor(address pool_, IERC20 token) {
        pool = pool_;
        token.approve(pool_, type(uint256).max);
    }

    function join(bytes calldata data) external payable {
        _call(data, msg.value);
    }

    function attack(bytes calldata withdrawCall, uint256 times) external {
        payload = withdrawCall;
        repeats = times;
        _call(withdrawCall, 0);
    }

    receive() external payable {
        if (reentries < repeats) {
            reentries++;
            _call(payload, 0);
        }
    }

    function _call(bytes memory data, uint256 value) private {
        (bool success, bytes memory reason) = pool.call{ value: value }(data);
        if (!success) {
            assembly {
                revert(add(reason, 32), mload(reason))
            }
        }
    }
}
