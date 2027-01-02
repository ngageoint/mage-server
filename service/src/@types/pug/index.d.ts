declare module 'pug' {

  export interface Options {
    filename?: string
    basedir?: string
    doctype?: string
    pretty?: boolean | string
    compileDebug?: boolean
    cache?: boolean
    [option: string]: any
  }

  export interface compileTemplate {
    (locals?: { [key: string]: any }): string
  }

  export function compileFile(path: string, options?: Options): compileTemplate
  export function renderFile(path: string, options?: Options & { [local: string]: any }): string
}
