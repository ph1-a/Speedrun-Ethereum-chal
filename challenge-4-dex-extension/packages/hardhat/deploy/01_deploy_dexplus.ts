import { parseEther } from "viem";
import { artifacts, deployScript } from "../rocketh/deploy.js";

/**
 * Deploys "DEXPlus" (our extension), using the Balloons token from the previous script.
 * Can be run again safely: contracts that did not change are reused and the pool is only created once.
 */
export default deployScript(
  async ({ deploy, execute, get, read, name, namedAccounts }) => {
    const { deployer } = namedAccounts;
    const balloons = get("Balloons");

    const dexPlus = await deploy("DEXPlus", {
      account: deployer,
      artifact: artifacts.DEXPlus,
      args: [balloons.address],
    });

    if ((await read(dexPlus, { functionName: "totalLiquidity", args: [] })) > 0n) return;

    const isLocal = name === "default" || name === "localhost";
    const seed = parseEther(isLocal ? "5" : "0.01");
    await execute(balloons, { functionName: "approve", args: [dexPlus.address, seed], account: deployer });
    await execute(dexPlus, { functionName: "init", args: [seed], value: seed, account: deployer });
  },
  { tags: ["DEXPlus"], dependencies: ["DEX"] },
);
