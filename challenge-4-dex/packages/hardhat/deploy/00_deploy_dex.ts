import { parseEther } from "viem";
import { artifacts, deployScript } from "../rocketh/deploy.js";

/**
 * Deploys "Balloons" and "DEX".
 *
 * On localhost, the deployer is a test account that is already funded.
 *
 * To deploy to a live network (e.g. `yarn deploy --network sepolia`), create a deployer account
 * with `yarn generate`, fund it, and check its balance with `yarn account`.
 */
export default deployScript(
  async ({ deploy, execute, read, name, namedAccounts }) => {
    const { deployer } = namedAccounts;

    const balloons = await deploy("Balloons", {
      account: deployer,
      artifact: artifacts.Balloons,
      args: [],
    });

    const dex = await deploy("DEX", {
      account: deployer,
      artifact: artifacts.DEX,
      args: [balloons.address],
    });

    // Skip the setup if it already ran, so an interrupted deploy can simply be started again.
    if ((await read(dex, { functionName: "totalLiquidity", args: [] })) > 0n) return;

    // Wallet used in the frontend; it gets 10 BAL to trade with. Set it in packages/hardhat/.env.
    const frontendAddress = process.env.FRONTEND_ADDRESS;
    if (frontendAddress) {
      await execute(balloons, {
        functionName: "transfer",
        args: [frontendAddress as `0x${string}`, parseEther("10")],
        account: deployer,
      });
    }

    // 5 ETH + 5 BAL on the local chain. Testnet ETH is scarce, so public networks start with 0.01 of each.
    const isLocal = name === "default" || name === "localhost";
    const seed = parseEther(isLocal ? "5" : "0.01");
    await execute(balloons, { functionName: "approve", args: [dex.address, seed], account: deployer });
    await execute(dex, { functionName: "init", args: [seed], value: seed, account: deployer });
  },
  // Tags are useful if you have multiple deploy files and only want to run one of them.
  // e.g. yarn deploy --tags DEX
  { tags: ["Balloons", "DEX"] },
);
