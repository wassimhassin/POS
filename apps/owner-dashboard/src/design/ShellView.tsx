// Phase 2.4H: source = the approved Owner Dashboard design (shell: sidebar, top bar, popovers, dialog, mobile tab bar, toast), extracted to shell.design.html; data-testid hooks added for E2E; the business name truncates on phones.
// GENERATED from the approved design export by scripts/design-to-jsx.mjs: do not edit by hand.
// Structure, inline styles and pseudo-states are the design's own; behaviour lives in the view model.
import { Fragment } from 'react';
import { css } from '../lib/css';
import type { ShellVM } from './shellVm';

export const ShellViewCss = `.dsh-h0:hover { background:var(--hover) !important; }
.dsh-h1:hover { color:var(--ink) !important; }
.dsh-h2:hover { background:var(--hover) !important; color:var(--ink) !important; }
.dsh-h3:hover { border-color:var(--line-2) !important; }`;

export function ShellView({ vm }: { vm: ShellVM }) {
  return (
    <div style={css(`display:contents`)}>
      <div style={css(`display:flex;min-height:100vh;background:var(--bg);color:var(--ink);font-family:'Geist',system-ui,sans-serif`)}>
        <div data-testid="nav-backdrop" onClick={vm.closeMobileNav} style={css(`position:fixed;inset:0;z-index:45;background:rgba(20,16,12,.38);opacity:${vm.ui.mBackOp};pointer-events:${vm.ui.mBackPe};transition:opacity .35s`)} />
        <div data-pop="org" style={css(`position:fixed;top:70px;left:12px;width:292px;z-index:70;background:var(--pop);border:1px solid var(--line);border-radius:18px;box-shadow:var(--shadow-pop);padding:8px;opacity:${vm.p.org.op};transform:${vm.p.org.tf};pointer-events:${vm.p.org.pe};transform-origin:top left;transition:opacity .2s ease,transform .3s cubic-bezier(.2,.9,.3,1)`)}>
          <div style={css(`padding:10px 12px 8px;font-size:11px;font-weight:500;letter-spacing:.09em;text-transform:uppercase;color:var(--ink-3)`)}>
            {"Organisations"}
          </div>
          {vm.orgList.map((o, i0) => (
            <Fragment key={i0}>
              <button onClick={o.pick} style={css(`width:100%;display:flex;align-items:center;gap:12px;padding:10px 12px;border-radius:12px;text-align:left;background:${o.bg}`)} className="dsh-h0">
                <span style={css(`width:32px;height:32px;flex:none;border-radius:10px;background:var(--solid);color:var(--solid-ink);display:grid;place-items:center;font-family:'Instrument Serif',serif;font-style:italic;font-size:20px;line-height:1;padding-bottom:2px`)}>
                  {o.mark}
                </span>
                <span style={css(`flex:1;min-width:0`)}>
                  <span style={css(`display:block;font-size:14px;font-weight:600`)}>
                    {o.name}
                  </span>
                  <span style={css(`display:block;font-size:12px;color:var(--ink-3);margin-top:2px`)}>
                    {o.sub}
                  </span>
                </span>
                <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:18px;line-height:1;color:var(--accent);opacity:${o.check}`)}>
                  {"check"}
                </span>
              </button>
            </Fragment>
          ))}
        </div>
        <aside data-testid="sidebar" data-open={vm.sbOpen} style={css(`position:${vm.ui.sbPos};top:0;left:0;align-self:flex-start;height:100vh;width:${vm.ui.sbW}px;flex:none;z-index:50;transform:${vm.ui.sbTf};transition:width .5s cubic-bezier(.7,0,.2,1),transform .45s cubic-bezier(.7,0,.2,1);background:var(--bg-2);border-right:1px solid var(--line);display:flex;flex-direction:column;overflow:hidden`)}>
          <div data-pop="org" style={css(`padding:14px 12px 6px`)}>
            <button onClick={vm.toggleOrg} title={vm.org.name} style={css(`width:100%;display:flex;align-items:center;gap:12px;padding:8px;border-radius:14px;text-align:left;white-space:nowrap`)} className="dsh-h0">
              <span style={css(`width:36px;height:36px;flex:none;border-radius:11px;background:var(--solid);color:var(--solid-ink);display:grid;place-items:center;font-family:'Instrument Serif',serif;font-style:italic;font-size:23px;line-height:1;padding-bottom:3px`)}>
                {vm.org.mark}
              </span>
              <span style={css(`flex:1;min-width:0;opacity:${vm.ui.lblOp};transition:opacity .25s`)}>
                <span style={css(`display:block;font-size:14px;font-weight:600;overflow:hidden;text-overflow:ellipsis`)}>
                  {vm.org.name}
                </span>
                <span style={css(`display:block;font-size:12px;color:var(--ink-3);margin-top:1px`)}>
                  {vm.org.sub}
                </span>
              </span>
              <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:18px;line-height:1;color:var(--ink-3);opacity:${vm.ui.lblOp}`)}>
                {"unfold_more"}
              </span>
            </button>
          </div>
          <nav className="dc-nav" style={css(`flex:1;min-height:0;overflow-y:auto;scrollbar-width:none;overflow-x:hidden;padding:0 12px 12px`)}>
            {vm.navGroups.map((g, i1) => (
              <Fragment key={i1}>
                <div style={css(`padding-top:10px`)}>
                  <div style={css(`height:28px;padding:0 16px;display:flex;align-items:center;font-size:11px;font-weight:500;letter-spacing:.09em;text-transform:uppercase;color:var(--ink-3);white-space:nowrap;opacity:${vm.ui.lblOp};transition:opacity .25s`)}>
                    {g.label}
                  </div>
                  <div style={css(`display:flex;flex-direction:column;gap:2px`)}>
                    {g.items.map((it, i2) => (
                      <Fragment key={i2}>
                        <button data-testid={it.tid} onClick={it.go} title={it.label} style={css(`position:relative;width:100%;height:40px;flex:none;display:flex;align-items:center;gap:14px;padding:0 16px;border-radius:12px;background:${it.bg};color:${it.color};box-shadow:${it.shadow};white-space:nowrap;text-align:left;transition:background .2s,color .2s,box-shadow .2s`)} className="dsh-h1">
                          <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:20px;line-height:1;flex:none;font-variation-settings:'FILL' ${it.fill}`)}>
                            {it.icon}
                          </span>
                          <span style={css(`flex:1;font-size:14px;font-weight:${it.fw};opacity:${vm.ui.lblOp};transition:opacity .25s;overflow:hidden;text-overflow:ellipsis`)}>
                            {it.label}
                          </span>
                          {it.badge && (
                            <>
                              <span style={css(`min-width:20px;height:20px;padding:0 6px;border-radius:10px;background:${it.badgeBg};color:var(--accent-ink);font-size:11px;font-weight:600;display:grid;place-items:center;opacity:${vm.ui.lblOp}`)}>
                                {it.badge}
                              </span>
                            </>
                          )}
                          {it.dot && (
                            <>
                              <span style={css(`position:absolute;top:9px;left:33px;width:7px;height:7px;border-radius:50%;background:${it.badgeBg};box-shadow:0 0 0 2px var(--bg-2)`)} />
                            </>
                          )}
                        </button>
                      </Fragment>
                    ))}
                  </div>
                </div>
              </Fragment>
            ))}
          </nav>
          <div style={css(`padding:12px;border-top:1px solid var(--line)`)}>
            <button onClick={vm.toggleCollapse} title={vm.collapseLabel} style={css(`width:100%;height:40px;display:flex;align-items:center;gap:14px;padding:0 16px;border-radius:12px;color:var(--ink-2);white-space:nowrap`)} className="dsh-h2">
              <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:20px;line-height:1;flex:none`)}>
                {vm.collapseIcon}
              </span>
              <span style={css(`font-size:13.5px;opacity:${vm.ui.lblOp};transition:opacity .25s`)}>
                {vm.collapseLabel}
              </span>
            </button>
          </div>
        </aside>
        <div style={css(`flex:1;min-width:0;display:flex;flex-direction:column`)}>
          <header style={css(`position:sticky;top:0;z-index:30;background:var(--glass);backdrop-filter:blur(14px) saturate(1.2);-webkit-backdrop-filter:blur(14px);border-bottom:1px solid var(--line)`)}>
            <div style={css(`max-width:1440px;margin:0 auto;padding:${vm.ui.topPad};display:flex;flex-wrap:wrap;align-items:center;gap:10px`)}>
              {vm.ui.mobile && (
                <>
                  <button data-testid="nav-open" onClick={vm.openMobileNav} aria-label="Menu" style={css(`width:40px;height:40px;border-radius:12px;display:grid;place-items:center`)} className="dsh-h0">
                    <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:22px;line-height:1`)}>
                      {"menu"}
                    </span>
                  </button>
                </>
              )}
              <div data-pop="biz" style={css(`position:relative;min-width:0;flex:${vm.ui.bizFlex}`)}>
                <button onClick={vm.toggleBiz} style={css(`height:44px;display:flex;align-items:center;gap:10px;padding:0 10px 0 6px;border-radius:12px;max-width:100%`)} className="dsh-h0">
                  <span style={css(`width:30px;height:30px;border-radius:9px;flex:none;background:var(--accent-soft);color:var(--accent);display:grid;place-items:center;font-family:'Instrument Serif',serif;font-style:italic;font-size:20px;line-height:1;padding-bottom:2px`)}>
                    {vm.biz.mark}
                  </span>
                  <span style={css(`display:flex;flex-direction:column;align-items:stretch;min-width:0;overflow:hidden;line-height:1.2;text-align:left`)}>
                    <span style={css(`font-size:14px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:200px`)}>
                      {vm.biz.name}
                    </span>
                    <span style={css(`font-size:11.5px;color:var(--ink-3);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:100%`)}>
                      {vm.biz.kindLine}
                    </span>
                  </span>
                  <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:18px;line-height:1;color:var(--ink-3);flex:none`)}>
                    {"expand_more"}
                  </span>
                </button>
                <div style={css(`position:absolute;top:calc(100% + 8px);left:0;width:310px;max-width:calc(100vw - 32px);z-index:60;background:var(--pop);border:1px solid var(--line);border-radius:18px;box-shadow:var(--shadow-pop);padding:8px;opacity:${vm.p.biz.op};transform:${vm.p.biz.tf};pointer-events:${vm.p.biz.pe};transform-origin:top left;transition:opacity .2s ease,transform .3s cubic-bezier(.2,.9,.3,1)`)}>
                  <div style={css(`padding:10px 12px 8px;font-size:11px;font-weight:500;letter-spacing:.09em;text-transform:uppercase;color:var(--ink-3)`)}>
                    {"Entreprises · "}
                    {vm.org.name}
                  </div>
                  {vm.bizList.map((b, i3) => (
                    <Fragment key={i3}>
                      <button onClick={b.pick} style={css(`width:100%;display:flex;align-items:center;gap:12px;padding:10px 12px;border-radius:12px;text-align:left;background:${b.bg}`)} className="dsh-h0">
                        <span style={css(`width:32px;height:32px;border-radius:9px;flex:none;background:var(--accent-soft);color:var(--accent);display:grid;place-items:center;font-family:'Instrument Serif',serif;font-style:italic;font-size:20px;line-height:1;padding-bottom:2px`)}>
                          {b.mark}
                        </span>
                        <span style={css(`flex:1;min-width:0`)}>
                          <span style={css(`display:block;font-size:14px;font-weight:600`)}>
                            {b.name}
                          </span>
                          <span style={css(`display:block;font-size:12px;color:var(--ink-3);margin-top:2px`)}>
                            {b.sub}
                          </span>
                        </span>
                        <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:18px;line-height:1;color:var(--accent);opacity:${b.check}`)}>
                          {"check"}
                        </span>
                      </button>
                    </Fragment>
                  ))}
                </div>
              </div>
              <div data-pop="branch" style={css(`position:relative;order:${vm.ui.brOrder};flex-basis:${vm.ui.brBasis};min-width:0`)}>
                {vm.multiBranch && (
                  <>
                    <button onClick={vm.toggleBranch} style={css(`height:40px;display:flex;align-items:center;gap:9px;padding:0 12px;border-radius:12px;background:var(--surface);border:1px solid var(--line);white-space:nowrap;width:${vm.ui.brW}`)} className="dsh-h3">
                      <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:18px;line-height:1;color:var(--ink-2)`)}>
                        {"storefront"}
                      </span>
                      <span style={css(`font-size:13.5px;font-weight:500`)}>
                        {vm.branchLabel}
                      </span>
                      <span style={css(`font-size:12px;color:var(--ink-3);flex:1;text-align:left`)}>
                        {vm.branchCount}
                      </span>
                      <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:18px;line-height:1;color:var(--ink-3)`)}>
                        {"expand_more"}
                      </span>
                    </button>
                    <div style={css(`position:absolute;top:calc(100% + 8px);left:0;width:330px;max-width:calc(100vw - 32px);z-index:60;background:var(--pop);border:1px solid var(--line);border-radius:18px;box-shadow:var(--shadow-pop);padding:8px;opacity:${vm.p.branch.op};transform:${vm.p.branch.tf};pointer-events:${vm.p.branch.pe};transform-origin:top left;transition:opacity .2s ease,transform .3s cubic-bezier(.2,.9,.3,1)`)}>
                      {vm.branchList.map((b, i4) => (
                        <Fragment key={i4}>
                          <button onClick={b.pick} style={css(`width:100%;display:flex;align-items:center;gap:12px;padding:10px 12px;border-radius:12px;text-align:left;background:${b.bg}`)} className="dsh-h0">
                            <span style={css(`width:8px;height:8px;border-radius:50%;flex:none;background:${b.dot}`)} />
                            <span style={css(`flex:1;min-width:0`)}>
                              <span style={css(`display:block;font-size:14px;font-weight:${b.fw}`)}>
                                {b.name}
                              </span>
                              <span style={css(`display:block;font-size:12px;color:var(--ink-3);margin-top:2px`)}>
                                {b.sub}
                              </span>
                            </span>
                            <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:18px;line-height:1;color:var(--accent);opacity:${b.check}`)}>
                              {"check"}
                            </span>
                          </button>
                        </Fragment>
                      ))}
                    </div>
                  </>
                )}
                {vm.singleBiz && (
                  <>
                    <div style={css(`height:40px;display:flex;align-items:center;gap:9px;padding:0 12px;border-radius:12px;border:1px dashed var(--line-2);white-space:nowrap`)}>
                      <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:18px;line-height:1;color:var(--ink-2)`)}>
                        {"storefront"}
                      </span>
                      <span style={css(`font-size:13.5px;font-weight:500`)}>
                        {vm.soloName}
                      </span>
                      <span style={css(`font-size:12px;color:var(--ink-3)`)}>
                        {"Établissement unique"}
                      </span>
                    </div>
                  </>
                )}
              </div>
              <div style={css(`flex:1`)} />
              <div data-pop="sync" style={css(`position:relative`)}>
                <button onClick={vm.toggleSync} aria-label="Synchronisation" style={css(`height:38px;display:flex;align-items:center;gap:9px;padding:${vm.ui.syncPad};border-radius:999px;background:var(--surface);border:1px solid var(--line);font-size:12.5px;color:var(--ink-2);white-space:nowrap`)} className="dsh-h3">
                  <span style={css(`position:relative;width:8px;height:8px;flex:none`)}>
                    <span style={css(`position:absolute;inset:0;border-radius:50%;background:${vm.sync.color}`)} />
                    <span style={css(`position:absolute;inset:-4px;border-radius:50%;border:1.5px solid ${vm.sync.color};animation:pulse 2.4s ease-out infinite`)} />
                  </span>
                  {vm.ui.notMobile && (
                    <>
                      <span>
                        <span style={css(`font-weight:600;color:var(--ink)`)}>
                          {vm.sync.title}
                        </span>
                        {" · "}
                        {vm.sync.when}
                      </span>
                    </>
                  )}
                </button>
                <div style={css(`position:absolute;top:calc(100% + 8px);right:0;width:370px;max-width:calc(100vw - 32px);z-index:60;background:var(--pop);border:1px solid var(--line);border-radius:20px;box-shadow:var(--shadow-pop);padding:20px;opacity:${vm.p.sync.op};transform:${vm.p.sync.tf};pointer-events:${vm.p.sync.pe};transform-origin:top right;transition:opacity .2s ease,transform .3s cubic-bezier(.2,.9,.3,1)`)}>
                  <div style={css(`font-family:'Instrument Serif',serif;font-size:24px;line-height:1.1`)}>
                    {"État des caisses"}
                  </div>
                  <div style={css(`font-size:12.5px;color:var(--ink-3);margin-top:4px`)}>
                    {"Dernière mise à jour · "}
                    {vm.sync.at}
                  </div>
                  <div style={css(`margin-top:14px;display:flex;flex-direction:column`)}>
                    {vm.sync.rows.map((r, i5) => (
                      <Fragment key={i5}>
                        <div style={css(`display:flex;align-items:flex-start;gap:12px;padding:12px 0;border-top:1px solid var(--line)`)}>
                          <span style={css(`width:8px;height:8px;border-radius:50%;flex:none;margin-top:6px;background:${r.color}`)} />
                          <span style={css(`flex:1;min-width:0`)}>
                            <span style={css(`display:block;font-size:13.5px;font-weight:600`)}>
                              {r.name}
                            </span>
                            <span style={css(`display:block;font-size:12px;color:${r.subColor};margin-top:2px`)}>
                              {r.sub}
                            </span>
                          </span>
                          <span style={css(`font-size:12px;color:var(--ink-3);white-space:nowrap;font-variant-numeric:tabular-nums`)}>
                            {r.terms}
                          </span>
                        </div>
                      </Fragment>
                    ))}
                  </div>
                  <div style={css(`display:flex;align-items:center;gap:10px;font-size:12px;color:var(--ink-3);padding:12px 0 16px;border-top:1px solid var(--line)`)}>
                    <span style={css(`width:22px;height:12px;border-radius:3px;flex:none;background:repeating-linear-gradient(135deg,var(--warn) 0 2px,transparent 2px 5px)`)} />
                    {" Hachures = chiffres pas encore à jour "}
                  </div>
                  <button onClick={vm.syncNow} style={css(`width:100%;height:44px;border-radius:14px;background:var(--solid);color:var(--solid-ink);font-size:14px;font-weight:600;display:flex;align-items:center;justify-content:center;gap:8px`)}>
                    <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:18px;line-height:1;animation:${vm.sync.spin}`)}>
                      {"sync"}
                    </span>
                    {vm.sync.btn}
                    {" "}
                  </button>
                </div>
              </div>
              <div data-pop="notif" style={css(`position:relative`)}>
                <button data-testid="notif-bell" onClick={vm.toggleNotif} aria-label="Notifications" style={css(`position:relative;width:38px;height:38px;border-radius:50%;background:var(--surface);border:1px solid var(--line);display:grid;place-items:center`)} className="dsh-h3">
                  <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:19px;line-height:1`)}>
                    {"notifications"}
                  </span>
                  {vm.notif.unread && (
                    <>
                      <span data-testid="notif-unread" style={css(`position:absolute;top:-3px;right:-3px;min-width:17px;height:17px;padding:0 4px;border-radius:9px;background:var(--accent);color:var(--accent-ink);font-size:10px;font-weight:700;display:grid;place-items:center;box-shadow:0 0 0 2px var(--bg)`)}>
                        {vm.notif.unread}
                      </span>
                    </>
                  )}
                </button>
                <div style={css(`position:absolute;top:calc(100% + 8px);right:${vm.ui.notifRight};width:390px;max-width:calc(100vw - 32px);z-index:60;background:var(--pop);border:1px solid var(--line);border-radius:20px;box-shadow:var(--shadow-pop);padding:8px;opacity:${vm.p.notif.op};transform:${vm.p.notif.tf};pointer-events:${vm.p.notif.pe};transform-origin:top right;transition:opacity .2s ease,transform .3s cubic-bezier(.2,.9,.3,1)`)}>
                  <div style={css(`display:flex;align-items:center;justify-content:space-between;padding:12px 12px 8px`)}>
                    <span style={css(`font-family:'Instrument Serif',serif;font-size:24px;line-height:1.1`)}>
                      {"Notifications"}
                    </span>
                    <button data-testid="notif-read-all" onClick={vm.readAll} style={css(`font-size:12.5px;font-weight:500;color:var(--accent)`)}>
                      {"Tout marquer comme lu"}
                    </button>
                  </div>
                  {vm.notif.items.map((n, i6) => (
                    <Fragment key={i6}>
                      <button data-testid="notif-item" data-kind={n.kind} onClick={n.open} style={css(`width:100%;display:flex;gap:12px;align-items:flex-start;padding:12px;border-radius:14px;text-align:left`)} className="dsh-h0">
                        <span style={css(`width:34px;height:34px;border-radius:10px;flex:none;display:grid;place-items:center;background:var(--hover);color:var(--ink-2)`)}>
                          <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:18px;line-height:1`)}>
                            {n.icon}
                          </span>
                        </span>
                        <span style={css(`flex:1;min-width:0`)}>
                          <span style={css(`display:block;font-size:13.5px;font-weight:${n.fw}`)}>
                            {n.title}
                          </span>
                          <span style={css(`display:block;font-size:12.5px;color:var(--ink-3);margin-top:2px;line-height:1.4`)}>
                            {n.body}
                          </span>
                        </span>
                        <span style={css(`display:flex;flex-direction:column;align-items:flex-end;gap:8px;flex:none`)}>
                          <span style={css(`font-size:11.5px;color:var(--ink-3)`)}>
                            {n.time}
                          </span>
                          <span style={css(`width:7px;height:7px;border-radius:50%;background:var(--accent);opacity:${n.dot}`)} />
                        </span>
                      </button>
                    </Fragment>
                  ))}
                </div>
              </div>
              <button onClick={vm.toggleTheme} aria-label="Changer de thème" title="Changer de thème" style={css(`display:${vm.ui.deskFlex};width:38px;height:38px;border-radius:50%;background:var(--surface);border:1px solid var(--line);align-items:center;justify-content:center`)} className="dsh-h3">
                <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:19px;line-height:1;transform:rotate(${vm.themeRot}deg);transition:transform .7s cubic-bezier(.5,1.6,.4,1)`)}>
                  {vm.themeIcon}
                </span>
              </button>
              <div data-pop="profile" style={css(`position:relative`)}>
                <button onClick={vm.toggleProfile} style={css(`height:42px;display:flex;align-items:center;gap:10px;padding:0 4px;border-radius:999px`)} className="dsh-h0">
                  <span style={css(`width:34px;height:34px;border-radius:50%;flex:none;background:var(--solid);color:var(--solid-ink);display:grid;place-items:center;font-size:12px;font-weight:600;letter-spacing:.02em`)}>
                    {vm.me.initials}
                  </span>
                  {vm.ui.wide && (
                    <>
                      <span style={css(`display:flex;flex-direction:column;align-items:flex-start;line-height:1.2;padding-right:8px`)}>
                        <span style={css(`font-size:13.5px;font-weight:600;white-space:nowrap`)}>
                          {vm.me.name}
                        </span>
                        <span style={css(`font-size:11.5px;color:var(--ink-3)`)}>
                          {vm.me.role}
                        </span>
                      </span>
                    </>
                  )}
                </button>
                <div style={css(`position:absolute;top:calc(100% + 8px);right:0;width:290px;z-index:60;background:var(--pop);border:1px solid var(--line);border-radius:20px;box-shadow:var(--shadow-pop);padding:8px;opacity:${vm.p.profile.op};transform:${vm.p.profile.tf};pointer-events:${vm.p.profile.pe};transform-origin:top right;transition:opacity .2s ease,transform .3s cubic-bezier(.2,.9,.3,1)`)}>
                  <div style={css(`display:flex;gap:12px;align-items:center;padding:12px 12px 14px;border-bottom:1px solid var(--line);margin-bottom:6px`)}>
                    <span style={css(`width:42px;height:42px;border-radius:50%;flex:none;background:var(--solid);color:var(--solid-ink);display:grid;place-items:center;font-size:14px;font-weight:600`)}>
                      {vm.me.initials}
                    </span>
                    <span style={css(`min-width:0`)}>
                      <span style={css(`display:block;font-size:14px;font-weight:600`)}>
                        {vm.me.name}
                      </span>
                      <span style={css(`display:block;font-size:12px;color:var(--ink-3);margin-top:2px`)}>
                        {vm.me.email}
                      </span>
                    </span>
                  </div>
                  {vm.profileItems.map((m, i7) => (
                    <Fragment key={i7}>
                      <button data-testid={m.tid} onClick={m.run} style={css(`width:100%;height:42px;display:flex;align-items:center;gap:12px;padding:0 12px;border-radius:12px;text-align:left;color:${m.color}`)} className="dsh-h0">
                        <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:19px;line-height:1`)}>
                          {m.icon}
                        </span>
                        <span style={css(`flex:1;font-size:13.5px`)}>
                          {m.label}
                        </span>
                        <span style={css(`font-size:12.5px;color:var(--ink-3)`)}>
                          {m.hint}
                        </span>
                      </button>
                    </Fragment>
                  ))}
                </div>
              </div>
            </div>
          </header>
          <main style={css(`flex:1;width:100%;max-width:1440px;margin:0 auto;padding:${vm.ui.mainPad}`)}>
            {" "}
            {vm.page}
            {" "}
          </main>
        </div>
        <div onClick={vm.dlgClose} style={css(`position:fixed;inset:0;z-index:110;background:rgba(20,16,12,.4);opacity:${vm.dl.op};pointer-events:${vm.dl.pe};transition:opacity .3s`)} />
        <div role="dialog" data-testid="dialog" style={css(`position:fixed;left:50%;top:50%;z-index:111;width:min(430px,calc(100vw - 32px));transform:translate(-50%,-50%) scale(${vm.dl.sc});opacity:${vm.dl.op};pointer-events:${vm.dl.pe};transition:opacity .25s ease,transform .4s cubic-bezier(.2,.9,.3,1.15);background:var(--pop);border-radius:24px;box-shadow:var(--shadow-pop);padding:28px`)}>
          <span style={css(`width:48px;height:48px;border-radius:15px;display:grid;place-items:center;background:${vm.dl.tint};color:${vm.dl.c}`)}>
            <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:24px;line-height:1`)}>
              {vm.dl.icon}
            </span>
          </span>
          <div style={css(`margin-top:18px;font-family:'Instrument Serif',serif;font-size:30px;line-height:1.08;text-wrap:pretty`)}>
            {vm.dl.title}
          </div>
          <p style={css(`margin:10px 0 0;font-size:14px;line-height:1.55;color:var(--ink-2);text-wrap:pretty`)}>
            {vm.dl.body}
          </p>
          <div style={css(`display:flex;gap:10px;margin-top:24px;flex-wrap:wrap`)}>
            {vm.dl.actions.map((a, i8) => (
              <Fragment key={i8}>
                <button onClick={a.run} style={css(`flex:1 1 140px;height:46px;border-radius:14px;background:${a.bg};color:${a.color};border:1px solid ${a.border};font-size:13.5px;font-weight:600;white-space:nowrap`)}>
                  {a.label}
                </button>
              </Fragment>
            ))}
          </div>
        </div>
        {vm.ui.mobile && (
          <>
            <nav style={css(`position:fixed;left:0;right:0;bottom:0;z-index:40;background:var(--glass);backdrop-filter:blur(14px) saturate(1.2);-webkit-backdrop-filter:blur(14px);border-top:1px solid var(--line);display:grid;grid-template-columns:repeat(5,minmax(0,1fr));padding:6px 6px calc(6px + env(safe-area-inset-bottom))`)}>
              {vm.tabBar.map((tb, i9) => (
                <Fragment key={i9}>
                  <button data-testid={tb.tid} onClick={tb.go} style={css(`position:relative;height:54px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px;border-radius:12px;color:${tb.color};transition:color .2s`)}>
                    <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:23px;line-height:1;font-variation-settings:'FILL' ${tb.fill}`)}>
                      {tb.icon}
                    </span>
                    <span style={css(`font-size:11px;font-weight:${tb.fw};white-space:nowrap`)}>
                      {tb.label}
                    </span>
                    {tb.dot && (
                      <>
                        <span style={css(`position:absolute;top:8px;left:calc(50% + 6px);width:7px;height:7px;border-radius:50%;background:var(--warn);box-shadow:0 0 0 2px var(--bg)`)} />
                      </>
                    )}
                  </button>
                </Fragment>
              ))}
            </nav>
          </>
        )}
        <div data-testid="toast" role="status" style={css(`position:fixed;left:50%;bottom:${vm.ui.toastB}px;z-index:100;transform:translateX(-50%) translateY(${vm.toast.y}px);opacity:${vm.toast.op};pointer-events:none;transition:opacity .3s,transform .5s cubic-bezier(.22,1,.36,1);background:var(--solid);color:var(--solid-ink);border-radius:999px;padding:12px 20px 12px 16px;font-size:13.5px;display:flex;align-items:center;gap:10px;box-shadow:var(--shadow-pop);max-width:calc(100vw - 32px)`)}>
          <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:19px;line-height:1`)}>
            {vm.toast.icon}
          </span>
          <span>
            {vm.toast.text}
          </span>
        </div>
      </div>
    </div>
  );
}
