import { t } from "../i18n";
import "../styles/modelconfig.css";
import type { ModelLimit, ModelRate } from "../port/port";
import { digits, shortId, type LimitText } from "./ModelLimits";
import { blank, checkedProblem, decimal, incomplete, sourceProblem, type PriceText } from "./ModelPrices";
import { ContextWindowField } from "./ContextWindowField";

const CURRENCIES = ["CNY", "USD"] as const;
const hostOf = (src: string) => { try { return new URL(src).host; } catch { return ""; } };

/** One list for a connection's models: each row carries both the token
 *  limits and, behind an optional section, its price. Splitting these into two
 *  lists made the same model appear twice and left the price fields vague
 *  about their per-million-token unit; one row says the unit once. */
export function ModelConfig({
  models, limits, onLimits, inherited, prices, onPrices, official = false, stored = {}, labels, onOpenSource,
}: {
  models: string[];
  limits: Record<string, LimitText>;
  onLimits: (next: Record<string, LimitText>) => void;
  inherited: (model: string) => ModelLimit | null | undefined;
  prices: Record<string, PriceText>;
  onPrices: (next: Record<string, PriceText>) => void;
  official?: boolean;
  stored?: Record<string, ModelRate>;
  labels?: Record<string, string>;
  onOpenSource?: (url: string) => void;
}) {
  const setLimit = (model: string, patch: Partial<LimitText>) =>
    onLimits({ ...limits, [model]: { ...(limits[model] ?? { win: "", out: "" }), ...patch } });
  const setPrice = (model: string, patch: Partial<PriceText>) =>
    onPrices({ ...prices, [model]: { ...(prices[model] ?? blank()), ...patch } });

  return (
    <div className="mc-group" role="group" aria-label={t("models.model_configuration")}>
      <ul className="me-list ml-list mc-list">
        {models.map((model) => {
          const lim = limits[model] ?? { win: "", out: "" };
          const from = inherited(model);
          const ownLimit = lim.win !== "" || lim.out !== "";
          const price = prices[model] ?? blank();
          const ownPrice = price.inp !== "" || price.out !== "";
          const foreign = official && ownPrice && stored[model] !== undefined && stored[model]!.official === false;
          const freeCached = foreign && price.hit !== "" && Number(price.hit) === 0 && Number(price.inp) > 0;
          return (
            <li key={model} className="mc-row" data-model={model} data-own-limit={ownLimit || undefined} data-own-price={ownPrice || undefined}>
              <div className="mc-name"><span className="me-name" title={model}>{labels?.[model] ?? shortId(model)}</span></div>
              <div className="mc-section mc-basic">
                <span className="mc-section-title">{t("models.basic_settings")}</span>
                <div className="mc-field">
                  <span className="mc-field-label">{t("common.context_window")}</span>
                  <ContextWindowField value={lim.win}
                    onChange={(tokens) => setLimit(model, { win: tokens })}
                    label={t("models.context_window_for_model", { model })}
                    placeholder={from?.contextWindow ? t("models.inherits_n", { n: from.contextWindow.toLocaleString("en-US") }) : t("models.inherits_not_declared")}
                    action="provider.draft" dataValue="model-window" />
                </div>
                <div className="mc-field">
                  <span className="mc-field-label">{t("models.maximum_output")}</span>
                  <span className="unit-field context-window-field">
                    <input data-action="provider.draft" data-value="model-max-output"
                      aria-label={t("models.max_output_for_model", { model })} inputMode="numeric" value={lim.out}
                      placeholder={from?.maxOutputTokens && from.maxOutputTokens > 0 ? t("models.inherits_n", { n: from.maxOutputTokens.toLocaleString("en-US") }) : t("models.inherits_automatic")}
                      onChange={(e) => setLimit(model, { out: digits(e.target.value) })} />
                    <i>{t("common.tokens_short")}</i>
                  </span>
                </div>
              </div>
              <div className="mc-section mc-price">
                <span className="mc-section-title">{t("models.optional_price_settings")}</span>
                <span className="mc-price-unit">{t("models.price_per_million_hint")}</span>
                <div className="mc-price-fields">
                  <span className="unit-field">
                    <input data-action="provider.draft" data-value="model-price-input" aria-label={t("usage.model_input_price", { model })}
                      aria-invalid={incomplete(price) && price.inp === "" ? true : undefined} inputMode="decimal" value={price.inp} placeholder={t("usage.unknown")}
                      onChange={(e) => setPrice(model, { inp: decimal(e.target.value) })} /><i>{t("common.input")}</i>
                  </span>
                  <span className="unit-field">
                    <input data-action="provider.draft" data-value="model-price-output" aria-label={t("usage.model_output_price", { model })}
                      aria-invalid={incomplete(price) && price.out === "" ? true : undefined} inputMode="decimal" value={price.out} placeholder={t("usage.unknown")}
                      onChange={(e) => setPrice(model, { out: decimal(e.target.value) })} /><i>{t("common.output")}</i>
                  </span>
                  <span className="unit-field">
                    <input data-action="provider.draft" data-value="model-price-cache" aria-label={t("usage.model_cache_hit_price", { model })}
                      inputMode="decimal" value={price.hit} placeholder={t("usage.same_as_input")}
                      onChange={(e) => setPrice(model, { hit: decimal(e.target.value) })} /><i>{t("common.cache_hit")}</i>
                  </span>
                  <select data-action="provider.draft" data-value="model-price-currency" aria-label={t("usage.model_currency", { model })} value={price.cur}
                    onChange={(e) => setPrice(model, { cur: e.target.value })}>
                    {CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
                  </select>
                </div>
                {ownPrice && (
                  <details className="mp-source" data-model={model}>
                    <summary>{t("usage.source_and_check_date")}</summary>
                    <span className="mp-source-fields">
                      <span className="unit-field mp-src">
                        <input type="text" data-action="provider.draft" data-value="model-price-source" aria-label={t("usage.source_of_the_price_for", { model })}
                          aria-invalid={sourceProblem(price.src) ? true : undefined} inputMode="url" autoComplete="off" spellCheck={false} value={price.src}
                          placeholder="https://" onChange={(e) => setPrice(model, { src: e.target.value.trim() })} /><i>{t("common.source")}</i>
                      </span>
                      <span className="unit-field mp-chk">
                        <input type="text" data-action="provider.draft" data-value="model-price-checked" aria-label={t("usage.check_date_of_the_price", { model })}
                          aria-invalid={checkedProblem(price.chk) ? true : undefined} inputMode="numeric" autoComplete="off" value={price.chk}
                          placeholder="YYYY-MM-DD" onChange={(e) => setPrice(model, { chk: e.target.value.trim() })} /><i>{t("usage.checked_on")}</i>
                      </span>
                    </span>
                    {sourceProblem(price.src) && <span className="why">{t("usage.the_source_must_be_an")}</span>}
                    {checkedProblem(price.chk) && <span className="why">{t("usage.the_check_date_cannot_be")}</span>}
                  </details>
                )}
                {ownPrice && price.src !== "" && !sourceProblem(price.src) && (
                  <span className="mp-source-line">
                    <span className="mp-host" title={price.src}>{hostOf(price.src)}</span>
                    {price.chk !== "" && !checkedProblem(price.chk) && <span className="mp-checked">{t("usage.checked_on_date_utc", { date: price.chk })}</span>}
                    {onOpenSource && (
                      <button type="button" className="act" data-action="provider.price-source" data-target={model} aria-label={t("usage.open_the_price_source_of", { model })}
                        onClick={() => onOpenSource(price.src)}>{t("common.open")}</button>
                    )}
                  </span>
                )}
                {incomplete(price) && <span className="why">{t("usage.fill_in_both_input_and")}</span>}
                {foreign && (
                  <span className="why mp-foreign">
                    <span>{t("usage.this_price_is_not_in")}</span>
                    {freeCached && <span>{t("usage.the_cache_hit_price_is")}</span>}
                    <button type="button" className="act" data-action="provider.draft" data-value="model-price-restore" aria-label={t("usage.model_restore_official_price", { model })}
                      onClick={() => setPrice(model, { inp: "", out: "", hit: "" })}>{t("usage.restore_official_price")}</button>
                  </span>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
