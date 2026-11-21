type RouteModule = Record<string, unknown>;
/** The AI SDK's default provider, served by appOS. */
export declare function apposProvider(): {
    specificationVersion: "v4";
    languageModel: (id: string) => import("@ai-sdk/provider").LanguageModelV4;
    embeddingModel: (id: string) => never;
    imageModel: (id: string) => never;
};
export declare function serve(table: {
    pathname: string;
    mod: RouteModule;
}[], env?: Record<string, string>): {
    fetch(request: Request): Promise<Response>;
};
export {};
