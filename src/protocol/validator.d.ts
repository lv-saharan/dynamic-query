import type { Issue } from "./error.js";
declare const validate: {
  (input: unknown): boolean;
  errors?: Issue[] | null;
};
export default validate;
