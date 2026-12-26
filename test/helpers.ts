import type {
  IBinaryData,
  ICredentialTestFunctions,
  IDataObject,
  IExecuteFunctions,
  IHttpRequestOptions,
  ILoadOptionsFunctions,
  INode,
  INodeExecutionData,
} from "n8n-workflow";
import { vi } from "vitest";

export const FAKE_PEAL_NODE: INode = {
  id: "node_peal_1",
  name: "Peal",
  parameters: {},
  position: [0, 0],
  type: "@peal-social/n8n-nodes-peal.peal",
  typeVersion: 1,
};

export interface MockExecuteOptions {
  authType?: string;
  binary?: Record<string, { buffer: Buffer; meta: IBinaryData }>;
  continueOnFail?: boolean;
  credentials?: IDataObject;
  items?: INodeExecutionData[];
  onAuthRequest?: (credName: string, opts: IHttpRequestOptions) => unknown;
  onRawRequest?: (opts: IHttpRequestOptions) => unknown;
  parameters?: Record<string, unknown>;
  timezone?: string;
}

export const makeFakeCredentialTestContext = (): ICredentialTestFunctions =>
  ({ helpers: {} }) as unknown as ICredentialTestFunctions;

export const makeMockExecuteContext = (
  options: MockExecuteOptions = {}
): IExecuteFunctions => {
  const items = options.items ?? [{ json: {} }];

  const authMock = vi.fn<
    (credName: string, reqOpts: IHttpRequestOptions) => Promise<unknown>
  >(async (credName, reqOpts) => {
    const result =
      options.onAuthRequest === undefined
        ? {}
        : options.onAuthRequest(credName, reqOpts);

    return await Promise.resolve(result);
  });

  const rawMock = vi.fn<(reqOpts: IHttpRequestOptions) => Promise<unknown>>(
    async (reqOpts) => {
      const result =
        options.onRawRequest === undefined ? {} : options.onRawRequest(reqOpts);

      return await Promise.resolve(result);
    }
  );

  return {
    continueOnFail: () => options.continueOnFail ?? false,
    getCredentials: vi.fn<() => Promise<IDataObject>>(
      async () =>
        await Promise.resolve(
          options.credentials ?? {
            apiKey: "peal_sk_synthetic_test",
            server: "https://api.peal.social/",
          }
        )
    ),
    getInputData: () => items,
    getNode: () => FAKE_PEAL_NODE,
    getNodeParameter: vi.fn<
      (name: string, itemIndex: number, fallback?: unknown) => unknown
    >((name, _itemIndex, fallback) => {
      if (name === "authentication") {
        return options.authType ?? "pealApi";
      }

      if (options.parameters !== undefined && name in options.parameters) {
        return options.parameters[name];
      }

      return fallback;
    }),
    getTimezone: () => options.timezone ?? "America/New_York",
    helpers: {
      assertBinaryData: (_itemIndex: number, propName: string) => {
        const entry = options.binary?.[propName];

        if (entry === undefined) {
          throw new Error(`Missing binary property ${propName}`);
        }

        return entry.meta;
      },
      constructExecutionMetaData: (
        data: INodeExecutionData[],
        meta: { itemData: { item: number } }
      ) => data.map((row) => ({ ...row, pairedItem: meta.itemData })),
      getBinaryDataBuffer: async (_itemIndex: number, propName: string) => {
        const entry = options.binary?.[propName];

        if (entry === undefined) {
          throw new Error(`Missing binary property ${propName}`);
        }

        return await Promise.resolve(entry.buffer);
      },
      httpRequest: rawMock,
      httpRequestWithAuthentication: authMock,
      returnJsonArray: (input: IDataObject | IDataObject[]) =>
        (Array.isArray(input) ? input : [input]).map((json) => ({ json })),
    },
  } as unknown as IExecuteFunctions;
};

export const asLoadOptionsContext = (
  ctx: IExecuteFunctions
): ILoadOptionsFunctions => ctx as unknown as ILoadOptionsFunctions;
