import {z} from "zod";

// Zod compiles a schema to code when it creates the schema. The content policy
// of the page does not permit this code, so the entry point imports this file
// before each file that has a schema.
z.config({jitless: true});
