/** Side-effect import: makes the keys of src/i18n/en/account.json available to `t()`. */
import dictionary from "@/i18n/en/account.json";
import { registerMessages } from "@/lib/i18n";

registerMessages(dictionary);
