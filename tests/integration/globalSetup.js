import { stopSharedFoundry } from "./harness.js";
import { stopHarnessFoundryFromState, sweepHarnessTempDirs } from "./foundryLaunch.js";

export default function setup() {
  return async () => {
    await stopSharedFoundry();
    await stopHarnessFoundryFromState();
    sweepHarnessTempDirs();
  };
}
