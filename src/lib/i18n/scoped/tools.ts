/** Side-effect import: makes the keys of src/i18n/en/tools.json available to `t()`. */
import dictionary from "@/i18n/en/tools.json";
import { registerMessages } from "@/lib/i18n";

registerMessages(dictionary);
