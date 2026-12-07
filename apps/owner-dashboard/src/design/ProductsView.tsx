// Phase 2.4H: source = the approved Owner Dashboard design (Produits, product editor, categories drawer), extracted to products.design.html; photo and sizes/extras blocks removed (no backend); the branch list shows the sale options (availability, QR menu).
// GENERATED from the approved design export by scripts/design-to-jsx.mjs: do not edit by hand.
// Structure, inline styles and pseudo-states are the design's own; behaviour lives in the view model.
import { Fragment } from 'react';
import { css } from '../lib/css';
import type { ProductsVM } from './productsVm';

export const ProductsViewCss = `.dpr-h0:hover { border-color:var(--ink-3) !important; }
.dpr-h1:hover { background:var(--hover) !important; }
.dpr-h2:hover { background:var(--hover) !important; color:var(--ink) !important; }
.dpr-h3:hover { color:var(--ink) !important; background:var(--hover) !important; }
.dpr-f4:focus { border-color:var(--accent) !important; box-shadow:0 0 0 3px var(--accent-soft) !important; }
.dpr-h5:hover { color:var(--neg) !important; border-color:var(--neg) !important; }
.dpr-h6:hover { color:var(--ink) !important; border-color:var(--ink-3) !important; }
.dpr-h7:hover { background:var(--neg-soft) !important; color:var(--neg) !important; }`;

export function ProductsView({ vm }: { vm: ProductsVM }) {
  return (
    <div style={css(`display:contents`)}>
      <div style={css(`display:flex;flex-direction:column;gap:${vm.ui.gap}px;animation:rise .5s cubic-bezier(.22,1,.36,1) both`)}>
        <section style={css(`display:flex;flex-wrap:wrap;align-items:flex-end;justify-content:space-between;gap:24px`)}>
          <div style={css(`min-width:0;flex:1 1 420px`)}>
            <div style={css(`font-size:12px;font-weight:500;letter-spacing:.09em;text-transform:uppercase;color:var(--ink-3)`)}>
              {"Produits · "}
              {vm.biz.name}
            </div>
            <h1 style={css(`margin:12px 0 0;font-family:'Instrument Serif',serif;font-weight:400;font-size:${vm.ui.h1}px;line-height:1;letter-spacing:-.015em`)}>
              {"Votre "}
              <em style={css(`font-style:italic`)}>
                {"carte"}
              </em>
            </h1>
            <p style={css(`margin:14px 0 0;max-width:640px;font-size:15px;line-height:1.55;color:var(--ink-2);text-wrap:pretty`)}>
              {vm.pr.sub}
            </p>
          </div>
          <div style={css(`display:flex;align-items:center;gap:8px;flex-wrap:wrap`)}>
            <button onClick={vm.openCats} style={css(`height:42px;display:flex;align-items:center;gap:8px;padding:0 14px;border-radius:14px;background:var(--surface);border:1px solid var(--line-2);font-size:13px;font-weight:500;white-space:nowrap`)} className="dpr-h0">
              <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:18px;line-height:1;color:var(--ink-2)`)}>
                {"category"}
              </span>
              {"Catégories"}
            </button>
            <button onClick={vm.newProduct} style={css(`height:42px;display:flex;align-items:center;gap:8px;padding:0 16px;border-radius:14px;background:var(--solid);color:var(--solid-ink);font-size:13px;font-weight:600;white-space:nowrap`)}>
              <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:18px;line-height:1`)}>
                {"add"}
              </span>
              {"Ajouter un produit"}
            </button>
          </div>
        </section>
        {vm.pr.wait.show && (
          <>
            <div style={css(`display:flex;align-items:center;gap:14px;padding:12px 16px;border-radius:16px;border:1px dashed var(--line-2);font-size:13px;color:var(--ink-2);flex-wrap:wrap;animation:rise .5s ease both`)}>
              <span style={css(`width:30px;height:16px;border-radius:4px;flex:none;background:repeating-linear-gradient(135deg,var(--warn) 0 2px,transparent 2px 5px)`)} />
              <span style={css(`flex:1;min-width:220px;line-height:1.5`)}>
                <span style={css(`font-weight:600;color:var(--ink)`)}>
                  {vm.pr.wait.title}
                </span>
                {" "}
                {vm.pr.wait.body}
                <span style={css(`display:block;font-size:12px;color:var(--ink-3);margin-top:3px`)}>
                  {vm.pr.wait.items}
                </span>
              </span>
              <button onClick={vm.pr.wait.open} style={css(`white-space:nowrap;height:32px;padding:0 14px;border-radius:999px;border:1px solid var(--line-2);font-size:12.5px;font-weight:500`)} className="dpr-h1">
                {"Voir la caisse"}
              </button>
            </div>
          </>
        )}
        <section style={css(`display:flex;flex-direction:column;gap:12px`)}>
          <div style={css(`display:flex;flex-wrap:wrap;gap:10px;align-items:center`)}>
            <label style={css(`display:flex;align-items:center;flex:${vm.ui.prSearchFlex};height:42px;border-radius:14px;background:var(--surface);border:1px solid var(--line-2)`)}>
              <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:19px;line-height:1;color:var(--ink-3);margin-left:13px`)}>
                {"search"}
              </span>
              <input value={vm.pr.q} onChange={vm.pr.setQ} placeholder="Rechercher un produit" aria-label="Rechercher un produit" style={css(`flex:1;min-width:0;height:100%;border:0;outline:0;background:transparent;padding:0 10px;font-size:13.5px`)} />
              {vm.pr.qOn && (
                <>
                  <button onClick={vm.pr.clearQ} aria-label="Effacer" style={css(`width:30px;height:30px;margin-right:6px;border-radius:50%;display:grid;place-items:center;color:var(--ink-2)`)} className="dpr-h1">
                    <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:17px;line-height:1`)}>
                      {"close"}
                    </span>
                  </button>
                </>
              )}
            </label>
            <div style={css(`flex:1`)} />
            <span style={css(`display:flex;align-items:center;gap:8px;font-size:12.5px;color:var(--ink-3);white-space:nowrap`)}>
              {vm.pr.st.spin && (
                <>
                  <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:16px;line-height:1;color:var(--accent);animation:spin 1.2s linear infinite`)}>
                    {"sync"}
                  </span>
                </>
              )}
              {vm.pr.st.dot && (
                <>
                  <span style={css(`width:7px;height:7px;border-radius:50%;background:${vm.pr.st.c}`)} />
                </>
              )}
              {" "}
              {vm.pr.st.txt}
              {" "}
            </span>
          </div>
          <div style={css(`display:flex;flex-wrap:${vm.ui.prChipWrap};gap:6px;overflow-x:${vm.ui.prChipOx};margin:0 -2px;padding:2px`)}>
            {vm.pr.chips.map((f, i0) => (
              <Fragment key={i0}>
                <button onClick={f.pick} style={css(`flex:none;height:32px;padding:0 13px;border-radius:999px;font-size:12.5px;font-weight:500;background:${f.bg};color:${f.color};border:1px solid ${f.border};display:flex;gap:6px;align-items:center;white-space:nowrap;transition:background .2s,color .2s,border-color .2s`)}>
                  {f.label}
                  <span style={css(`opacity:.6;font-variant-numeric:tabular-nums`)}>
                    {f.n}
                  </span>
                </button>
              </Fragment>
            ))}
          </div>
        </section>
        <section style={css(`background:var(--surface);border-radius:24px;padding:${vm.ui.tp};min-width:0`)}>
          {vm.loading && (
            <>
              {vm.sales.skel.map((sk, i1) => (
                <Fragment key={i1}>
                  <div style={css(`height:64px;border-bottom:1px solid var(--line);display:flex;align-items:center;gap:14px`)}>
                    <div style={css(`width:44px;height:44px;border-radius:12px;flex:none;background:linear-gradient(90deg,var(--sk) 0%,var(--sk-2) 50%,var(--sk) 100%);background-size:200% 100%;animation:shimmer 1.3s linear infinite`)} />
                    <div style={css(`width:${sk.w}%;height:12px;border-radius:6px;background:linear-gradient(90deg,var(--sk) 0%,var(--sk-2) 50%,var(--sk) 100%);background-size:200% 100%;animation:shimmer 1.3s linear infinite`)} />
                  </div>
                </Fragment>
              ))}
            </>
          )}
          {vm.pr.showList && (
            <>
              <div style={css(`opacity:${vm.sales.tb.op};transform:translateY(${vm.sales.tb.y}px);transition:${vm.sales.tb.tr}`)}>
                {vm.pr.groups.map((g, i2) => (
                  <Fragment key={i2}>
                    <div style={css(`padding-bottom:8px`)}>
                      <div style={css(`display:flex;align-items:baseline;gap:10px;padding:14px 0 10px;border-bottom:1px solid var(--line)`)}>
                        <span style={css(`font-family:'Instrument Serif',serif;font-size:23px;line-height:1.1`)}>
                          {g.name}
                        </span>
                        <span style={css(`font-size:12px;color:var(--ink-3)`)}>
                          {g.n}
                        </span>
                      </div>
                      {g.rows.map((r, i3) => (
                        <Fragment key={i3}>
                          <div data-testid="product-row" data-product={r.name} data-available={r.avail} onClick={r.edit} style={css(`display:grid;grid-template-columns:${vm.ui.prCols};gap:16px;align-items:center;padding:10px;margin:2px -10px 0;border-radius:12px;cursor:pointer;transition:background .2s`)} className="dpr-h1">
                            <span style={css(`width:44px;height:44px;border-radius:12px;overflow:hidden;background:var(--accent-soft);color:var(--accent);display:grid;place-items:center;font-family:'Instrument Serif',serif;font-style:italic;font-size:22px;line-height:1;opacity:${r.thOp};transition:opacity .3s`)}>
                              {r.hasPhoto && (
                                <>
                                  {r.img}
                                </>
                              )}
                              {r.noPhoto && (
                                <>
                                  <span style={css(`padding-bottom:2px`)}>
                                    {r.letter}
                                  </span>
                                </>
                              )}
                            </span>
                            <span style={css(`min-width:0`)}>
                              <span style={css(`display:flex;align-items:center;gap:6px;min-width:0`)}>
                                <span style={css(`font-size:14px;font-weight:600;color:${r.nc};white-space:nowrap;overflow:hidden;text-overflow:ellipsis;transition:color .3s`)}>
                                  {r.name}
                                </span>
                                {r.syncShow && (
                                  <>
                                    <span title={r.syncTitle} style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:15px;line-height:1;flex:none;color:${r.syncC};animation:${r.syncAnim}`)}>
                                      {r.syncIcon}
                                    </span>
                                  </>
                                )}
                              </span>
                              {r.hasSub && (
                                <>
                                  <span style={css(`display:block;font-size:12px;color:${r.subC};margin-top:3px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis`)}>
                                    {r.sub}
                                  </span>
                                </>
                              )}
                            </span>
                            <span style={css(`display:${vm.ui.prCatD};font-size:13px;color:var(--ink-2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis`)}>
                              {r.cat}
                            </span>
                            <span style={css(`display:${vm.ui.prPriceD};text-align:right;font-size:14px;font-weight:600;font-variant-numeric:tabular-nums;white-space:nowrap;color:${r.nc}`)}>
                              {r.price}
                              {" "}
                              <span style={css(`font-size:11.5px;font-weight:500;color:var(--ink-3)`)}>
                                {"DT"}
                              </span>
                            </span>
                            <button data-testid="product-available" onClick={r.toggle} aria-label={r.swAria} style={css(`display:flex;align-items:center;justify-content:flex-end;gap:9px;height:36px;font-size:12.5px;color:${r.swC};white-space:nowrap`)}>
                              <span style={css(`display:${vm.ui.prSwLbl}`)}>
                                {r.swLabel}
                              </span>
                              <span style={css(`position:relative;width:30px;height:18px;border-radius:9px;flex:none;background:${r.swTrack};transition:background .25s`)}>
                                <span style={css(`position:absolute;top:2px;left:${r.swX}px;width:14px;height:14px;border-radius:50%;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.25);transition:left .35s cubic-bezier(.3,1.5,.5,1)`)} />
                              </span>
                            </button>
                            <div data-pop={r.pk} onClick={r.stop} style={css(`position:relative;display:${vm.ui.prMenuD}`)}>
                              <button onClick={r.menu} aria-label="Plus d’actions" style={css(`width:34px;height:34px;border-radius:10px;display:grid;place-items:center;color:var(--ink-2)`)} className="dpr-h2">
                                <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:20px;line-height:1`)}>
                                  {"more_horiz"}
                                </span>
                              </button>
                              <div style={css(`position:absolute;top:calc(100% + 6px);right:0;width:210px;z-index:24;background:var(--pop);border:1px solid var(--line);border-radius:16px;box-shadow:var(--shadow-pop);padding:6px;transition:opacity .2s ease,transform .3s cubic-bezier(.2,.9,.3,1);opacity:${r.p.op};transform:${r.p.tf};pointer-events:${r.p.pe};transform-origin:top right`)}>
                                {r.acts.map((m, i4) => (
                                  <Fragment key={i4}>
                                    <button onClick={m.run} style={css(`width:100%;height:40px;display:flex;align-items:center;gap:12px;padding:0 12px;border-radius:10px;text-align:left;font-size:13.5px;color:${m.c}`)} className="dpr-h1">
                                      <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:18px;line-height:1`)}>
                                        {m.icon}
                                      </span>
                                      {m.label}
                                    </button>
                                  </Fragment>
                                ))}
                              </div>
                            </div>
                          </div>
                        </Fragment>
                      ))}
                    </div>
                  </Fragment>
                ))}
                {vm.pr.archOpen && (
                  <>
                    <div style={css(`padding-top:6px;animation:rise .4s cubic-bezier(.22,1,.36,1) both`)}>
                      <div style={css(`display:flex;align-items:baseline;gap:10px;padding:14px 0 10px;border-bottom:1px solid var(--line)`)}>
                        <span style={css(`font-family:'Instrument Serif',serif;font-size:23px;line-height:1.1;color:var(--ink-2)`)}>
                          {"Archivés"}
                        </span>
                        <span style={css(`font-size:12px;color:var(--ink-3)`)}>
                          {"Retirés des caisses · historique conservé"}
                        </span>
                      </div>
                      {vm.pr.archRows.map((r, i5) => (
                        <Fragment key={i5}>
                          <div style={css(`display:flex;align-items:center;gap:14px;padding:10px 0;border-bottom:1px solid var(--line)`)}>
                            <span style={css(`width:44px;height:44px;border-radius:12px;flex:none;background:var(--hover);color:var(--ink-3);display:grid;place-items:center;font-family:'Instrument Serif',serif;font-style:italic;font-size:22px;line-height:1`)}>
                              {r.letter}
                            </span>
                            <span style={css(`flex:1;min-width:0`)}>
                              <span style={css(`display:block;font-size:14px;font-weight:500;color:var(--ink-2)`)}>
                                {r.name}
                              </span>
                              <span style={css(`display:block;font-size:12px;color:var(--ink-3);margin-top:3px`)}>
                                {r.sub}
                              </span>
                            </span>
                            <button onClick={r.restore} style={css(`height:32px;padding:0 14px;border-radius:999px;border:1px solid var(--line-2);font-size:12.5px;font-weight:500;white-space:nowrap`)} className="dpr-h1">
                              {"Restaurer"}
                            </button>
                          </div>
                        </Fragment>
                      ))}
                    </div>
                  </>
                )}
              </div>
            </>
          )}
          {vm.pr.state.show && (
            <>
              <div style={css(`min-height:320px;border-radius:18px;border:1px dashed var(--line-2);display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;padding:28px;gap:10px;animation:rise .45s ease both`)}>
                <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:30px;line-height:1;color:var(--ink-3)`)}>
                  {vm.pr.state.icon}
                </span>
                <div style={css(`font-family:'Instrument Serif',serif;font-size:28px;line-height:1.1`)}>
                  {vm.pr.state.title}
                </div>
                <p style={css(`margin:0;max-width:420px;font-size:13.5px;line-height:1.55;color:var(--ink-2);text-wrap:pretty`)}>
                  {vm.pr.state.body}
                </p>
                <button onClick={vm.pr.state.run} style={css(`margin-top:8px;height:38px;padding:0 18px;border-radius:999px;background:var(--solid);color:var(--solid-ink);font-size:13px;font-weight:600`)}>
                  {vm.pr.state.cta}
                </button>
              </div>
            </>
          )}
          {vm.pr.archLink.show && (
            <>
              <div style={css(`display:flex;justify-content:center;padding-top:16px`)}>
                <button onClick={vm.pr.archLink.run} style={css(`font-size:12.5px;font-weight:500;color:var(--ink-3);display:flex;align-items:center;gap:6px;height:32px;padding:0 10px;border-radius:999px`)} className="dpr-h3">
                  <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:17px;line-height:1`)}>
                    {"inventory"}
                  </span>
                  {vm.pr.archLink.label}
                </button>
              </div>
            </>
          )}
        </section>
        <div style={css(`display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;padding:4px 2px 8px;font-size:12px;color:var(--ink-3)`)}>
          <span>
            {"Prix en dinars (DT), TVA incluse. Un nouveau prix s’applique aux prochaines commandes ; les commandes passées gardent leur prix d’origine."}
          </span>
          <span>
            {vm.pr.foot}
          </span>
        </div>
      </div>
      <div onClick={vm.closeEditor} style={css(`position:fixed;inset:0;z-index:83;background:rgba(20,16,12,.34);opacity:${vm.pe.op};pointer-events:${vm.pe.pe};transition:opacity .4s`)} />
      <aside data-testid="product-editor" data-open={vm.pe.op} style={css(`position:fixed;top:0;right:0;bottom:0;z-index:93;width:${vm.ui.edW};background:var(--surface-2);box-shadow:var(--shadow-pop);transform:${vm.pe.tf};transition:transform .6s cubic-bezier(.22,1,.36,1);display:flex;flex-direction:column`)}>
        <div style={css(`display:flex;align-items:center;justify-content:space-between;gap:12px;padding:14px 18px 14px 28px;border-bottom:1px solid var(--line)`)}>
          <span style={css(`font-size:12px;font-weight:500;letter-spacing:.09em;text-transform:uppercase;color:var(--ink-3);white-space:nowrap`)}>
            {vm.pe.kicker}
          </span>
          <button onClick={vm.closeEditor} aria-label="Fermer" style={css(`width:36px;height:36px;border-radius:50%;display:grid;place-items:center`)} className="dpr-h1">
            <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:20px;line-height:1`)}>
              {"close"}
            </span>
          </button>
        </div>
        <div style={css(`flex:1;overflow-y:auto`)}>
          {vm.pe.has && (
            <>
              <div style={css(`padding:${vm.ui.odPad};display:flex;flex-direction:column;gap:24px`)}>
                <div style={css(`display:flex;gap:18px;align-items:flex-start;animation:rise .5s cubic-bezier(.22,1,.36,1) .08s both`)}>
                  <div style={css(`flex:1;min-width:0`)}>
                    <div style={css(`display:flex;justify-content:space-between;align-items:baseline;gap:10px;font-size:12.5px;font-weight:500;color:var(--ink-2);margin-bottom:8px;white-space:nowrap`)}>
                      <span>
                        {"Nom du produit"}
                      </span>
                    </div>
                    <input data-testid="editor-name" value={vm.pe.d.name} onChange={vm.pe.setName} placeholder="ex. Café Yasmine" style={css(`width:100%;height:52px;border-radius:12px;border:1px solid ${vm.pe.nameBd};background:var(--surface);padding:0 14px;font-family:'Instrument Serif',serif;font-size:24px;outline:0;transition:border-color .2s,box-shadow .2s`)} className="dpr-f4" />
                    {vm.pe.hasNameErr && (
                      <>
                        <div style={css(`display:flex;align-items:center;gap:6px;font-size:12.5px;color:var(--neg);margin-top:7px;animation:rise .3s ease both`)}>
                          <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:15px;line-height:1`)}>
                            {"error"}
                          </span>
                          {vm.pe.nameErr}
                        </div>
                      </>
                    )}
                  </div>
                </div>
                <div style={css(`display:grid;grid-template-columns:${vm.ui.edCols};gap:14px;position:relative;z-index:3;animation:rise .5s cubic-bezier(.22,1,.36,1) .12s both`)}>
                  <div>
                    <div style={css(`display:flex;justify-content:space-between;align-items:baseline;gap:10px;font-size:12.5px;font-weight:500;color:var(--ink-2);margin-bottom:8px;white-space:nowrap`)}>
                      <span>
                        {"Catégorie"}
                      </span>
                    </div>
                    <div data-pop="ed-cat" style={css(`position:relative`)}>
                      <button onClick={vm.pe.toggleCat} style={css(`width:100%;height:46px;display:flex;align-items:center;gap:8px;padding:0 12px 0 14px;border-radius:12px;border:1px solid var(--line-2);background:var(--surface);font-size:14px;text-align:left`)} className="dpr-h0">
                        <span style={css(`flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis`)}>
                          {vm.pe.catLabel}
                        </span>
                        <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:18px;line-height:1;color:var(--ink-3)`)}>
                          {"expand_more"}
                        </span>
                      </button>
                      <div style={css(`position:absolute;top:calc(100% + 6px);left:0;right:0;z-index:5;max-height:280px;overflow-y:auto;background:var(--pop);border:1px solid var(--line);border-radius:16px;box-shadow:var(--shadow-pop);padding:6px;transition:opacity .2s ease,transform .3s cubic-bezier(.2,.9,.3,1);opacity:${vm.pe.catPop.op};transform:${vm.pe.catPop.tf};pointer-events:${vm.pe.catPop.pe};transform-origin:top left`)}>
                        {vm.pe.catOpts.map((co, i6) => (
                          <Fragment key={i6}>
                            <button onClick={co.pick} style={css(`width:100%;height:40px;display:flex;align-items:center;gap:10px;padding:0 12px;border-radius:10px;text-align:left;font-size:13.5px;background:${co.bg}`)} className="dpr-h1">
                              <span style={css(`flex:1`)}>
                                {co.name}
                              </span>
                              <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:17px;line-height:1;color:var(--accent);opacity:${co.check}`)}>
                                {"check"}
                              </span>
                            </button>
                          </Fragment>
                        ))}
                      </div>
                    </div>
                  </div>
                  <div>
                    <div style={css(`display:flex;justify-content:space-between;align-items:baseline;gap:10px;font-size:12.5px;font-weight:500;color:var(--ink-2);margin-bottom:8px;white-space:nowrap`)}>
                      <span>
                        {"Prix de vente"}
                      </span>
                      <span style={css(`font-weight:400;color:var(--ink-3);min-width:0;overflow:hidden;text-overflow:ellipsis`)}>
                        {"TVA incluse"}
                      </span>
                    </div>
                    <label style={css(`display:flex;align-items:center;height:46px;border-radius:12px;border:1px solid ${vm.pe.priceBd};background:var(--surface);padding:0 14px;gap:8px;transition:border-color .2s`)}>
                      <input data-testid="editor-price" value={vm.pe.d.price} onChange={vm.pe.setPrice} onBlur={vm.pe.fmtPrice} inputMode="decimal" placeholder="0,000" style={css(`flex:1;min-width:0;border:0;outline:0;background:transparent;font-size:16px;font-weight:600;font-variant-numeric:tabular-nums`)} />
                      <span style={css(`font-size:13px;font-weight:600;color:var(--ink-3)`)}>
                        {"DT"}
                      </span>
                    </label>
                    {vm.pe.hasPriceErr && (
                      <>
                        <div style={css(`display:flex;align-items:center;gap:6px;font-size:12.5px;color:var(--neg);margin-top:7px;animation:rise .3s ease both`)}>
                          <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:15px;line-height:1`)}>
                            {"error"}
                          </span>
                          {vm.pe.priceErr}
                        </div>
                      </>
                    )}
                  </div>
                </div>
                {vm.pe.pNote.show && (
                  <>
                    <div style={css(`display:flex;gap:12px;align-items:flex-start;margin-top:-8px;padding:13px 16px;border-radius:14px;background:var(--accent-soft);font-size:12.5px;line-height:1.5;color:var(--ink);animation:rise .35s ease both`)}>
                      <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:18px;line-height:1;color:var(--accent)`)}>
                        {"history"}
                      </span>
                      <span>
                        {vm.pe.pNote.text}
                      </span>
                    </div>
                  </>
                )}
                <div style={css(`animation:rise .5s cubic-bezier(.22,1,.36,1) .16s both`)}>
                  <div style={css(`display:flex;justify-content:space-between;align-items:baseline;gap:10px;font-size:12.5px;font-weight:500;color:var(--ink-2);margin-bottom:8px;white-space:nowrap`)}>
                    <span>
                      {"Description"}
                    </span>
                    <span style={css(`font-weight:400;color:var(--ink-3);min-width:0;overflow:hidden;text-overflow:ellipsis`)}>
                      {"Facultatif"}
                    </span>
                  </div>
                  <textarea value={vm.pe.d.desc} onChange={vm.pe.setDesc} rows={2} placeholder="Quelques mots affichés sur la caisse et le menu" style={css(`width:100%;border-radius:12px;border:1px solid var(--line-2);background:var(--surface);padding:12px 14px;font:inherit;font-size:14px;line-height:1.5;resize:vertical;outline:0;transition:border-color .2s,box-shadow .2s`)} className="dpr-f4" />
                </div>
                <div style={css(`animation:rise .5s cubic-bezier(.22,1,.36,1) .2s both`)}>
                  <div style={css(`display:flex;justify-content:space-between;align-items:baseline;gap:10px;font-size:12.5px;font-weight:500;color:var(--ink-2);margin-bottom:8px;white-space:nowrap`)}>
                    <span>
                      {"Préparation"}
                    </span>
                    <span style={css(`font-weight:400;color:var(--ink-3);min-width:0;overflow:hidden;text-overflow:ellipsis`)}>
                      {"Où le bon est imprimé"}
                    </span>
                  </div>
                  <div style={css(`display:flex;padding:4px;border-radius:14px;background:var(--bg-2);border:1px solid var(--line);gap:2px`)}>
                    {vm.pe.dests.map((ds, i7) => (
                      <Fragment key={i7}>
                        <button onClick={ds.pick} style={css(`flex:1;height:38px;border-radius:10px;font-size:13px;font-weight:${ds.fw};background:${ds.bg};color:${ds.color};box-shadow:${ds.shadow};display:flex;align-items:center;justify-content:center;gap:7px;transition:background .25s,color .25s,box-shadow .25s`)}>
                          <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:17px;line-height:1`)}>
                            {ds.icon}
                          </span>
                          {ds.label}
                        </button>
                      </Fragment>
                    ))}
                  </div>
                </div>
                <div style={css(`animation:rise .5s cubic-bezier(.22,1,.36,1) .24s both`)}>
                  <div style={css(`display:flex;justify-content:space-between;align-items:baseline;gap:10px;font-size:12.5px;font-weight:500;color:var(--ink-2);margin-bottom:8px;white-space:nowrap`)}>
                    <span>
                      {vm.pe.brTitle}
                    </span>
                    <span style={css(`font-weight:400;color:var(--ink-3);min-width:0;overflow:hidden;text-overflow:ellipsis`)}>
                      {vm.pe.brCount}
                    </span>
                  </div>
                  <div style={css(`border-top:1px solid var(--line)`)}>
                    {vm.pe.brs.map((b, i8) => (
                      <Fragment key={i8}>
                        <button onClick={b.toggle} style={css(`width:100%;display:flex;align-items:center;gap:12px;padding:12px 0;border-bottom:1px solid var(--line);text-align:left`)}>
                          <span style={css(`flex:1;min-width:0`)}>
                            <span style={css(`display:block;font-size:14px;font-weight:500`)}>
                              {b.name}
                            </span>
                            <span style={css(`display:block;font-size:12px;color:${b.subC};margin-top:2px`)}>
                              {b.sub}
                            </span>
                          </span>
                          <span style={css(`position:relative;width:30px;height:18px;border-radius:9px;flex:none;background:${b.track};transition:background .25s`)}>
                            <span style={css(`position:absolute;top:2px;left:${b.x}px;width:14px;height:14px;border-radius:50%;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.25);transition:left .35s cubic-bezier(.3,1.5,.5,1)`)} />
                          </span>
                        </button>
                      </Fragment>
                    ))}
                  </div>
                  {vm.pe.hasBrErr && (
                    <>
                      <div style={css(`display:flex;align-items:center;gap:6px;font-size:12.5px;color:var(--neg);margin-top:7px;animation:rise .3s ease both`)}>
                        <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:15px;line-height:1`)}>
                          {"error"}
                        </span>
                        {vm.pe.brErr}
                      </div>
                    </>
                  )}
                </div>
                {vm.pe.isEdit && (
                  <>
                    <div style={css(`display:flex;gap:12px;align-items:flex-start;padding:14px 16px;border-radius:14px;background:var(--hover);font-size:12.5px;line-height:1.5;color:var(--ink-2)`)}>
                      <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:18px;line-height:1;color:${vm.pe.sync.c};animation:${vm.pe.sync.anim}`)}>
                        {vm.pe.sync.icon}
                      </span>
                      <span>
                        {vm.pe.sync.text}
                      </span>
                    </div>
                  </>
                )}
              </div>
            </>
          )}
        </div>
        {vm.pe.confirm && (
          <>
            <div style={css(`padding:16px 28px 20px;border-top:1px solid var(--line);display:flex;gap:10px;align-items:center;flex-wrap:wrap;animation:rise .3s ease both`)}>
              <span style={css(`flex:1 1 180px;font-size:13.5px`)}>
                <span style={css(`display:block;font-weight:600`)}>
                  {"Modifications non enregistrées"}
                </span>
                <span style={css(`display:block;font-size:12px;color:var(--ink-3);margin-top:2px`)}>
                  {"Elles seront perdues si vous fermez."}
                </span>
              </span>
              <button onClick={vm.pe.keep} style={css(`height:46px;padding:0 18px;border-radius:14px;border:1px solid var(--line-2);font-size:13.5px;font-weight:600`)}>
                {"Continuer"}
              </button>
              <button onClick={vm.pe.discard} style={css(`height:46px;padding:0 18px;border-radius:14px;background:var(--neg);color:#fff;font-size:13.5px;font-weight:600`)}>
                {"Abandonner"}
              </button>
            </div>
          </>
        )}
        {vm.pe.noConfirm && (
          <>
            <div style={css(`padding:16px 28px 20px;border-top:1px solid var(--line);display:flex;gap:10px;align-items:center`)}>
              {vm.pe.isEdit && (
                <>
                  <button onClick={vm.pe.archive} title="Archiver" aria-label="Archiver" style={css(`width:46px;height:46px;flex:none;border-radius:14px;border:1px solid var(--line-2);display:grid;place-items:center;color:var(--ink-2)`)} className="dpr-h5">
                    <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:19px;line-height:1`)}>
                      {"archive"}
                    </span>
                  </button>
                  <button onClick={vm.pe.duplicate} title="Dupliquer" aria-label="Dupliquer" style={css(`width:46px;height:46px;flex:none;border-radius:14px;border:1px solid var(--line-2);display:grid;place-items:center;color:var(--ink-2)`)} className="dpr-h6">
                    <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:19px;line-height:1`)}>
                      {"content_copy"}
                    </span>
                  </button>
                </>
              )}
              <div style={css(`flex:1`)} />
              <button onClick={vm.closeEditor} style={css(`height:46px;padding:0 18px;border-radius:14px;border:1px solid var(--line-2);font-size:13.5px;font-weight:600`)}>
                {"Annuler"}
              </button>
              <button data-testid="editor-save" onClick={vm.pe.save} style={css(`height:46px;padding:0 20px;border-radius:14px;background:var(--solid);color:var(--solid-ink);font-size:13.5px;font-weight:600;display:flex;align-items:center;gap:8px;white-space:nowrap`)}>
                <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:18px;line-height:1;animation:${vm.pe.saveSpin}`)}>
                  {vm.pe.saveIcon}
                </span>
                {vm.pe.saveLabel}
              </button>
            </div>
          </>
        )}
      </aside>
      <div onClick={vm.closeCats} style={css(`position:fixed;inset:0;z-index:83;background:rgba(20,16,12,.34);opacity:${vm.pc.op};pointer-events:${vm.pc.pe};transition:opacity .4s`)} />
      <aside style={css(`position:fixed;top:0;right:0;bottom:0;z-index:93;width:min(460px,100vw);background:var(--surface-2);box-shadow:var(--shadow-pop);transform:${vm.pc.tf};transition:transform .6s cubic-bezier(.22,1,.36,1);display:flex;flex-direction:column`)}>
        <div style={css(`display:flex;align-items:center;justify-content:space-between;padding:14px 18px 14px 28px;border-bottom:1px solid var(--line)`)}>
          <span style={css(`font-size:12px;font-weight:500;letter-spacing:.09em;text-transform:uppercase;color:var(--ink-3)`)}>
            {"Catégories · "}
            {vm.biz.name}
          </span>
          <button onClick={vm.closeCats} aria-label="Fermer" style={css(`width:36px;height:36px;border-radius:50%;display:grid;place-items:center`)} className="dpr-h1">
            <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:20px;line-height:1`)}>
              {"close"}
            </span>
          </button>
        </div>
        <div style={css(`flex:1;overflow-y:auto;padding:${vm.ui.odPad}`)}>
          <h3 style={css(`margin:0;font-family:'Instrument Serif',serif;font-weight:400;font-size:36px;line-height:1.05`)}>
            {"Catégories"}
          </h3>
          <p style={css(`margin:8px 0 0;font-size:13.5px;line-height:1.5;color:var(--ink-2)`)}>
            {"L’ordre ci-dessous est celui des onglets sur vos caisses."}
          </p>
          <div style={css(`margin-top:20px;border-top:1px solid var(--line)`)}>
            {vm.pc.rows.map((c, i9) => (
              <Fragment key={i9}>
                <div style={css(`display:flex;align-items:center;gap:10px;min-height:60px;padding:8px 10px;margin:0 -10px;border-bottom:1px solid var(--line);border-radius:12px;background:${c.bg};transition:background .8s ease`)}>
                  <span style={css(`width:26px;flex:none;font-family:'Instrument Serif',serif;font-size:20px;line-height:1;color:var(--ink-3);font-variant-numeric:tabular-nums`)}>
                    {c.idx}
                  </span>
                  {c.editing && (
                    <>
                      <input value={vm.pc.name} onChange={vm.pc.setName} onKeyDown={vm.pc.key} autoFocus={true} aria-label="Nom de la catégorie" style={css(`flex:1;min-width:0;height:40px;border-radius:10px;border:1px solid var(--accent);box-shadow:0 0 0 3px var(--accent-soft);background:var(--surface);padding:0 12px;font-size:14px;outline:0`)} />
                      <button onClick={vm.pc.commit} aria-label="Valider" style={css(`width:34px;height:34px;border-radius:10px;display:grid;place-items:center;background:var(--solid);color:var(--solid-ink)`)}>
                        <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:18px;line-height:1`)}>
                          {"check"}
                        </span>
                      </button>
                      <button onClick={vm.pc.cancel} aria-label="Annuler" style={css(`width:34px;height:34px;border-radius:10px;display:grid;place-items:center;color:var(--ink-2)`)} className="dpr-h1">
                        <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:18px;line-height:1`)}>
                          {"close"}
                        </span>
                      </button>
                    </>
                  )}
                  {c.idle && (
                    <>
                      <span style={css(`flex:1;min-width:0`)}>
                        <span style={css(`display:block;font-size:14px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis`)}>
                          {c.name}
                        </span>
                        <span style={css(`display:block;font-size:12px;color:var(--ink-3);margin-top:2px`)}>
                          {c.count}
                        </span>
                      </span>
                      <span style={css(`display:flex;gap:2px;flex:none`)}>
                        <button onClick={c.up} aria-label="Monter" style={css(`width:32px;height:32px;border-radius:9px;display:grid;place-items:center;color:var(--ink-2);opacity:${c.upOp}`)} className="dpr-h1">
                          <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:18px;line-height:1`)}>
                            {"arrow_upward"}
                          </span>
                        </button>
                        <button onClick={c.down} aria-label="Descendre" style={css(`width:32px;height:32px;border-radius:9px;display:grid;place-items:center;color:var(--ink-2);opacity:${c.downOp}`)} className="dpr-h1">
                          <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:18px;line-height:1`)}>
                            {"arrow_downward"}
                          </span>
                        </button>
                        <button onClick={c.rename} aria-label="Renommer" style={css(`width:32px;height:32px;border-radius:9px;display:grid;place-items:center;color:var(--ink-2)`)} className="dpr-h1">
                          <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:17px;line-height:1`)}>
                            {"edit"}
                          </span>
                        </button>
                        <button onClick={c.archive} aria-label="Archiver" style={css(`width:32px;height:32px;border-radius:9px;display:grid;place-items:center;color:var(--ink-2)`)} className="dpr-h7">
                          <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:17px;line-height:1`)}>
                            {"archive"}
                          </span>
                        </button>
                      </span>
                    </>
                  )}
                </div>
              </Fragment>
            ))}
          </div>
          <div style={css(`margin-top:20px`)}>
            <div style={css(`display:flex;justify-content:space-between;align-items:baseline;gap:10px;font-size:12.5px;font-weight:500;color:var(--ink-2);margin-bottom:8px;white-space:nowrap`)}>
              <span>
                {"Nouvelle catégorie"}
              </span>
            </div>
            <div style={css(`display:flex;gap:8px`)}>
              <input value={vm.pc.newName} onChange={vm.pc.setNew} onKeyDown={vm.pc.newKey} placeholder="ex. Desserts" style={css(`flex:1;min-width:0;height:46px;border-radius:12px;border:1px solid ${vm.pc.newBd};background:var(--surface);padding:0 14px;font-size:14px;outline:0;transition:border-color .2s,box-shadow .2s`)} className="dpr-f4" />
              <button onClick={vm.pc.add} style={css(`height:46px;padding:0 18px;border-radius:12px;background:var(--solid);color:var(--solid-ink);font-size:13.5px;font-weight:600;white-space:nowrap`)}>
                {"Ajouter"}
              </button>
            </div>
            {vm.pc.hasErr && (
              <>
                <div style={css(`display:flex;align-items:center;gap:6px;font-size:12.5px;color:var(--neg);margin-top:7px;animation:rise .3s ease both`)}>
                  <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:15px;line-height:1`)}>
                    {"error"}
                  </span>
                  {vm.pc.err}
                </div>
              </>
            )}
          </div>
          {vm.pc.hasArch && (
            <>
              <div style={css(`margin-top:30px`)}>
                <div style={css(`font-size:11px;font-weight:500;letter-spacing:.09em;text-transform:uppercase;color:var(--ink-3);padding-bottom:8px;border-bottom:1px solid var(--line)`)}>
                  {"Archivées"}
                </div>
                {vm.pc.arch.map((c, i10) => (
                  <Fragment key={i10}>
                    <div style={css(`display:flex;align-items:center;gap:12px;padding:12px 0;border-bottom:1px solid var(--line)`)}>
                      <span style={css(`flex:1;font-size:14px;color:var(--ink-2)`)}>
                        {c.name}
                      </span>
                      <button onClick={c.restore} style={css(`height:32px;padding:0 14px;border-radius:999px;border:1px solid var(--line-2);font-size:12.5px;font-weight:500`)} className="dpr-h1">
                        {"Restaurer"}
                      </button>
                    </div>
                  </Fragment>
                ))}
              </div>
            </>
          )}
        </div>
      </aside>
    </div>
  );
}
