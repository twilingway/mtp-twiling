import { getTechnicalIndicatorDefinition } from "../../model/technical-indicators/definitions.js";
import { isIndicatorOutputAvailable } from "../../model/technical-indicators/input-graph.js";
import type { TechnicalIndicatorInstance } from "../../model/technical-indicators/types.js";

type Input = TechnicalIndicatorInstance["input"];
export const technicalInputKey = (input: NonNullable<Input>) =>
  JSON.stringify([input.instanceId, input.outputId]);

/** Stable identities and active numeric outputs; descendants cannot become their own source. */
export function technicalInputOptions(
  instances: readonly TechnicalIndicatorInstance[],
  receiverId: string
) {
  const byId = new Map(instances.map((instance) => [instance.id, instance]));
  return instances.flatMap((instance, index) => {
    const visited = new Set<string>();
    let upstream: TechnicalIndicatorInstance | undefined = instance;
    while (upstream) {
      if (upstream.id === receiverId || visited.has(upstream.id)) return [];
      visited.add(upstream.id);
      upstream = upstream.input ? byId.get(upstream.input.instanceId) : undefined;
    }
    const definition = getTechnicalIndicatorDefinition(instance.definitionId);
    if (definition?.status !== "computed") return [];
    return definition.outputs
      .filter((output) => isIndicatorOutputAvailable(instance, output.id))
      .map((output) => {
        const input: NonNullable<Input> = {
          kind: "indicator-output",
          instanceId: instance.id,
          outputId: output.id
        };
        return {
          key: technicalInputKey(input),
          input,
          label: `${definition.shortTitle} #${index + 1} [${instance.id}] · ${output.title}`
        };
      });
  });
}
