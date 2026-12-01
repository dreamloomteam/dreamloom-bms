declare module 'unpdf' {
  export function getDocumentProxy(data: Uint8Array): Promise<{
    numPages: number;
    getPage(pageNumber: number): Promise<{
      getTextContent(): Promise<{
        items: Array<{
          str?: string;
          transform?: number[];
          width?: number;
          height?: number;
        }>;
      }>;
    }>;
  }>;

  export function extractText(
    data: Uint8Array,
    options?: { mergePages?: boolean }
  ): Promise<{ totalPages: number; text: string | string[] }>;
}
