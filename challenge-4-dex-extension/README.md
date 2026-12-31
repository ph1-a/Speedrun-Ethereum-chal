# DEXPlus: phần mở rộng tùy chọn của challenge 4

Thư mục này tách riêng khỏi `challenge-4-dex`. Challenge 4 chạy bình thường mà không cần nó.

`DEXPlus.sol` giữ công thức giá của DEX và thêm: chống front-running (lượng tối thiểu, deadline), chống reentrancy, chống lỗi làm tròn, gộp dự trữ vào một storage slot.

## Cài đặt

Chạy từ thư mục gốc của repo. Lệnh chỉ thêm file mới, không ghi đè file nào của challenge 4.

Windows (PowerShell):

```powershell
Copy-Item -Recurse -Force challenge-4-dex-extension\packages challenge-4-dex\
```

macOS / Linux:

```sh
cp -r challenge-4-dex-extension/packages challenge-4-dex/
```

## Chạy

```sh
cd challenge-4-dex
yarn install
yarn test
yarn workspace @se-2/hardhat hardhat run scripts/simulateDex.ts --network hardhat
```

- `yarn test`: 29 test, gồm 12 của challenge và 17 của DEXPlus.
- Lệnh cuối: 8 thí nghiệm trong báo cáo.

Sau khi cài, `yarn deploy` sẽ deploy cả DEXPlus. Để chỉ deploy DEX gốc, dùng `yarn deploy --tags DEX`.

Các contract trong `contracts/bench` cố ý có lỗi hoặc chỉ để đo gas. Không deploy chúng.

## Gỡ bỏ

Xóa các file sau trong `challenge-4-dex/packages/hardhat`:

- `contracts/DEXPlus.sol`, `contracts/ReentrantTrader.sol`, thư mục `contracts/bench`
- `deploy/01_deploy_dexplus.ts`
- `test/DEXPlus.ts`
- `scripts/simulateDex.ts`
