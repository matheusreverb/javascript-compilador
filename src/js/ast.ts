export type Expr =
  | { type: "NumberLiteral"; value: number; raw: string }
  | { type: "StringLiteral"; value: string }
  | { type: "BooleanLiteral"; value: boolean }
  | { type: "NullLiteral" }
  | { type: "UndefinedLiteral" }
  | { type: "Identifier"; name: string }
  | { type: "ArrayLiteral"; elements: Expr[] }
  | { type: "ObjectLiteral"; properties: { key: string; value: Expr; kind?: "get" | "set" | "spread"; computed?: Expr }[] }
  | { type: "Spread"; argument: Expr }
  | { type: "Sequence"; exprs: Expr[] }
  | { type: "Unary"; op: string; argument: Expr }
  | { type: "Update"; op: "++" | "--"; prefix: boolean; argument: Expr }
  | { type: "Binary"; op: string; left: Expr; right: Expr }
  | { type: "Logical"; op: "&&" | "||" | "??"; left: Expr; right: Expr }
  | { type: "Assign"; op: string; target: Expr; value: Expr }
  | { type: "Conditional"; test: Expr; consequent: Expr; alternate: Expr }
  | { type: "Call"; callee: Expr; args: Expr[] }
  | { type: "New"; callee: Expr; args: Expr[] }
  | { type: "Member"; object: Expr; property: Expr; computed: boolean }
  | { type: "Function"; name: string | null; params: string[]; rest?: string | null; length?: number; body: Stmt[]; arrow: boolean };

export type Stmt =
  | { type: "VarDecl"; kind: "var" | "let" | "const"; declarations: { name: string; init: Expr | null }[] }
  /** `display`: nome visível (`fn.name`) quando o ligador de módulos renomeou o binding por colisão */
  | { type: "FunctionDecl"; name: string; display?: string; params: string[]; rest?: string | null; length?: number; body: Stmt[] }
  /** módulos: só aparecem no topo de um arquivo e somem na ligação (`src/compiler/modules.ts`) */
  | { type: "Import"; source: string; defaultName: string | null; namespace: string | null; named: { imported: string; local: string }[] }
  | { type: "Export"; specifiers: { local: string; exported: string }[]; source: string | null }
  | { type: "ExportAll"; source: string; as: string | null }
  | { type: "Return"; argument: Expr | null }
  | { type: "If"; test: Expr; consequent: Stmt; alternate: Stmt | null }
  | { type: "While"; test: Expr; body: Stmt }
  | { type: "For"; init: Stmt | null; test: Expr | null; update: Expr | null; body: Stmt }
  | { type: "Block"; body: Stmt[] }
  | { type: "Throw"; argument: Expr }
  | { type: "Try"; block: Stmt[]; param: string | null; handler: Stmt[] | null; finalizer: Stmt[] | null }
  | { type: "Break"; label?: string }
  | { type: "Continue"; label?: string }
  | { type: "DoWhile"; body: Stmt; test: Expr }
  | { type: "Switch"; disc: Expr; cases: { test: Expr | null; body: Stmt[] }[] }
  | { type: "Labeled"; label: string; body: Stmt }
  | { type: "ExprStmt"; expression: Expr }
  | { type: "Empty" };

export interface Program {
  type: "Program";
  body: Stmt[];
}
