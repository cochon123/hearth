/**
 * The description of the model handed to the AI is generated from the same definitions as the types and the checks
 * (`shapes.ts`, `operations.ts`). There is no second place to keep in step.
 */
import { z } from "zod";
import { Operation, Transaction } from "./operations";
import { Doc } from "./shapes";

export const operationJsonSchema = () => z.toJSONSchema(Operation);
export const transactionJsonSchema = () => z.toJSONSchema(Transaction);
export const documentJsonSchema = () => z.toJSONSchema(Doc);
