import type {
  IDataObject,
  IExecuteFunctions,
  INodeProperties,
} from "n8n-workflow";

import type { PealExecutionCache } from "../transport/peal-api.js";

export interface ResourceActionModule {
  description: INodeProperties[];
  execute: (
    ctx: IExecuteFunctions,
    operation: string,
    itemIndex: number,
    cache: PealExecutionCache
  ) => Promise<IDataObject | IDataObject[]>;
}
