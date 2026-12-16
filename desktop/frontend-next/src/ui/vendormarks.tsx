// vendormarks.tsx — vendor artwork keyed by the slug a preset declares.
//
// The slugs are the kernel's: a preset declares the vendor it runs, and the
// list of those vendors lives in internal/contract/config/vendor_slugs.json.
// A vendor here that the kernel does not serve would draw a mark nobody can
// reach, so there is none; a vendor the kernel serves that has no artwork
// yet is still named, so it reads as a name and not as a blank.
const FILES = import.meta.glob("../assets/vendor-marks/*.svg", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

export const MARKS: Record<string, { file: string; name: string }> = {
  deepseek: { file: "deepseek-color", name: "DeepSeek" },
  zhipu: { file: "zhipu-color", name: "Zhipu" },
  kimi: { file: "kimi-color", name: "Kimi" },
  minimax: { file: "minimax-color", name: "MiniMax" },
  qwen: { file: "qwen-color", name: "Qwen" },
  mimo: { file: "xiaomimimo", name: "MiMo" },
  longcat: { file: "longcat-color", name: "LongCat" },
  stepfun: { file: "stepfun-color", name: "StepFun" },
  openrouter: { file: "openrouter", name: "OpenRouter" },
  openai: { file: "openai", name: "OpenAI" },
  google: { file: "gemini-color", name: "Google" },
  nvidia: { file: "nvidia-color", name: "NVIDIA" },
  ollama: { file: "ollama", name: "Ollama" },
  volcengine: { file: "volcengine-color", name: "Volcengine" },
  opencode: { file: "opencode", name: "OpenCode" },
  // Vendors the kernel serves that have no artwork yet: they are named, and
  // the name is what a reader sees.
  gmi: { file: "", name: "GMI" },
  huggingface: { file: "", name: "Hugging Face" },
  kilocode: { file: "", name: "Kilo Code" },
  novita: { file: "", name: "Novita" },
  "token-rhythm": { file: "", name: "Token Rhythm" },
  vercel: { file: "", name: "Vercel" },
  siliconflow: { file: "", name: "SiliconFlow" },
};

const SOURCE = new Map<string, string>();
for (const [slug, { file }] of Object.entries(MARKS)) {
  const raw = FILES[`../assets/vendor-marks/${file}.svg`];
  if (raw) SOURCE.set(slug, raw.replace(/<title>.*?<\/title>/, "").replace(/ style="[^"]*"/, ""));
}

export function hasVendorMark(slug: string | undefined): slug is string {
  return !!slug && SOURCE.has(slug);
}

export function vendorName(slug: string): string {
  return MARKS[slug]?.name ?? slug;
}

/** Slugs in declaration order, for galleries that list every known vendor. */
export function vendorSlugs(): string[] {
  return [...SOURCE.keys()];
}

export function VendorMark({ slug, size = 18 }: { slug: string; size?: number }) {
  const svg = SOURCE.get(slug);
  if (!svg) return null;
  return <i className="vendor-mark" data-mark={slug} style={{ width: size, height: size }} aria-hidden="true" dangerouslySetInnerHTML={{ __html: svg }} />;
}
