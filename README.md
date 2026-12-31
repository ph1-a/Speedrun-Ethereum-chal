# Speedrun Ethereum: challenge 0–5

Bài cá nhân Lab 03, môn Blockchain. Mỗi thư mục là một project [Scaffold-ETH 2](https://scaffoldeth.io) độc lập (Hardhat + Next.js), tạo từ starter code chính thức của [speedrunethereum.com](https://speedrunethereum.com).

| # | Challenge | Contract chính | Số test pass |
|---|---|---|---|
| 0 | [Tokenization](challenge-0-tokenization) | [`YourCollectible.sol`](challenge-0-tokenization/packages/hardhat/contracts/YourCollectible.sol) | 3 |
| 1 | [Crowdfunding](challenge-1-crowdfunding) | [`CrowdFund.sol`](challenge-1-crowdfunding/packages/hardhat/contracts/CrowdFund.sol) | 13 |
| 2 | [Token Vendor](challenge-2-token-vendor) | [`YourToken.sol`](challenge-2-token-vendor/packages/hardhat/contracts/YourToken.sol), [`Vendor.sol`](challenge-2-token-vendor/packages/hardhat/contracts/Vendor.sol) | 13 |
| 3 | [Dice Game](challenge-3-dice-game) | [`RiggedRoll.sol`](challenge-3-dice-game/packages/hardhat/contracts/RiggedRoll.sol) | 8 |
| 4 | [DEX](challenge-4-dex) | [`DEX.sol`](challenge-4-dex/packages/hardhat/contracts/DEX.sol) | 12 |
| 5 | [Oracles](challenge-5-oracles) | [`WhitelistOracle.sol`](challenge-5-oracles/packages/hardhat/contracts/00_Whitelist/WhitelistOracle.sol), [`StakingOracle.sol`](challenge-5-oracles/packages/hardhat/contracts/01_Staking/StakingOracle.sol), [`OptimisticOracle.sol`](challenge-5-oracles/packages/hardhat/contracts/02_Optimistic/OptimisticOracle.sol) | 81 |

## Phần mở rộng: DEXPlus (bài nhóm, tùy chọn)

[`challenge-4-dex-extension`](challenge-4-dex-extension) chứa DEXPlus, bản mở rộng của challenge 4, và các thí nghiệm trong báo cáo. Challenge 4 không phụ thuộc vào thư mục này. Cách cài đặt nằm trong README của thư mục.

## Chạy thử

Cần Node.js 22.13 trở lên, Yarn và Git.

```sh
cd challenge-1-crowdfunding   # hoặc thư mục khác
yarn install
yarn test
```

Để mở giao diện, chạy ba lệnh sau trong ba terminal, rồi vào http://localhost:3000:

```sh
yarn chain
yarn deploy
yarn start
```
