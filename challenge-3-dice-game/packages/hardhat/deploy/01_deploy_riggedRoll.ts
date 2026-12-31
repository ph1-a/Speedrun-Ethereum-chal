import { artifacts, deployScript } from "../rocketh/deploy.js";

/**
 * Deploys "RiggedRoll", pointed at the DiceGame deployed by the previous script.
 */
export default deployScript(
  async env => {
    const { deployer } = env.namedAccounts;
    const diceGame = env.get("DiceGame");

    const riggedRoll = await env.deploy("RiggedRoll", {
      account: deployer,
      artifact: artifacts.RiggedRoll,
      args: [diceGame.address],
    });

    // Wallet used in the frontend; it must own RiggedRoll to call withdraw().
    // Set it in packages/hardhat/.env. If it is not set, the deployer stays the owner.
    const frontendAddress = process.env.FRONTEND_ADDRESS;
    const owner = await env.read(riggedRoll, { functionName: "owner", args: [] });
    if (frontendAddress && owner.toLowerCase() !== frontendAddress.toLowerCase()) {
      await env.execute(riggedRoll, {
        functionName: "transferOwnership",
        args: [frontendAddress as `0x${string}`],
        account: deployer,
      });
    }
  },
  { tags: ["RiggedRoll"] },
);
