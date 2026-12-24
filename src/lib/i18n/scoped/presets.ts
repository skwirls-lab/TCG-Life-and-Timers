/** Side-effect import: makes the keys of src/i18n/en/presets.json available to `t()`. */
import dictionary from "@/i18n/en/presets.json";
import { registerMessages } from "@/lib/i18n";

registerMessages(dictionary);
