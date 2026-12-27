import type {StandardSchemaWithJSON} from "@modelcontextprotocol/server";
import type {z} from "zod";

/** Remove the rule that rejects additional fields from one JSON Schema. */
const openObject: NonNullable<z.core.ToJSONSchemaParams["override"]> = (
  {jsonSchema},
) => {
  if (jsonSchema.additionalProperties === false) {
    delete jsonSchema.additionalProperties;
  }
};

/**
 * Advertise an output schema that accepts fields which a later server adds.
 *
 * A client can keep the tool list of the server that it first connected to and
 * use those schemas to check the results of a newer server. A closed schema
 * then rejects a successful result because of one new field. The server itself
 * still checks each result against the given schema, so a tool cannot return a
 * field that it does not declare.
 */
export function openOutputSchema(
  schema: StandardSchemaWithJSON,
): StandardSchemaWithJSON {
  const standard = schema["~standard"];
  return {
    "~standard": {
      ...standard,
      jsonSchema: {
        input: (options) => standard.jsonSchema.input(options),
        output: (options) => standard.jsonSchema.output({
          ...options,
          libraryOptions: {...options.libraryOptions, override: openObject},
        }),
      },
    },
  };
}
