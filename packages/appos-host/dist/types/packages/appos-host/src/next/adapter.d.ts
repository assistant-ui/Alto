interface Output {
    id: string;
    pathname: string;
    filePath?: string;
    sourcePage?: string;
    parentOutputId?: string;
    fallback?: {
        filePath?: string;
    };
}
interface BuildContext {
    outputs: {
        pages: Output[];
        pagesApi: Output[];
        appPages: Output[];
        appRoutes: Output[];
        prerenders: Output[];
        staticFiles: Output[];
        middleware?: Output;
    };
    projectDir: string;
    distDir: string;
    config: {
        pageExtensions?: string[];
    };
}
/** Names in the project's .env files that aren't NEXT_PUBLIC_: server secrets. */
export declare function serverEnvNames(projectDir: string): string[];
export declare function writeApp(ctx: BuildContext): Promise<{
    out: string;
    routes: string[];
    warnings: string[];
}>;
declare const adapter: {
    name: string;
    modifyConfig<C extends {
        images?: object;
    }>(config: C, { phase }: {
        phase: string;
    }): C;
    onBuildComplete(ctx: BuildContext): Promise<void>;
};
export default adapter;
