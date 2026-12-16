import { SseHook } from "./sse_hook";
import type { EnvironmentReport } from "./environment";

// Startup detection as the settings page reads it: the cached view boot wrote,
// and a forced re-probe that refreshes the same snapshot.
export class SseEnvironment extends SseHook {
  environment() {
    return this.get<EnvironmentReport>("/environment");
  }
  refreshEnvironment() {
    return this.post0<EnvironmentReport>("/environment/refresh");
  }
}
