import React from 'react';
import {
  Activity,
  ArrowLeftRight,
  ChevronLeft,
  ChevronRight,
  LayoutDashboard,
  Link2,
  ShieldCheck,
  TrendingUp,
} from 'lucide-react';
import type { NavTab } from '../types/gravity';

interface SidebarProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  onOpenLanding?: () => void;
  collapsed: boolean;
  onToggleCollapse: () => void;
  anonUserId: string;
  cacheLatencyMs: number;
  connectedCount: number;
}

const NAV_ITEMS: {
  id: NavTab;
  label: string;
  shortLabel: string;
  icon: React.FC<{ size?: number }>;
  isAnalytics?: boolean;
}[] = [
  { id: 'dashboard', label: 'Dashboard', shortLabel: 'Home', icon: LayoutDashboard },
  { id: 'charts', label: 'Unified Charts', shortLabel: 'Charts', icon: TrendingUp },
  { id: 'transfer', label: 'Transfer Playlists', shortLabel: 'Transfer', icon: ArrowLeftRight },
  {
    id: 'stats',
    label: 'Stats for Nerds',
    shortLabel: 'Stats',
    icon: Activity,
    isAnalytics: true,
  },
  { id: 'connections', label: 'Connections', shortLabel: 'Privacy', icon: Link2 },
];

export const Sidebar: React.FC<SidebarProps> = ({
  activeTab,
  onSelectTab,
  onOpenLanding,
  collapsed,
  onToggleCollapse,
  anonUserId,
  cacheLatencyMs,
  connectedCount,
}) => {
  const shortAnon = `${anonUserId.slice(0, 9)}…${anonUserId.slice(-4)}`;

  return (
    <>
      <aside className={`gl-sidebar ${collapsed ? 'is-collapsed' : ''}`} aria-label="Main navigation">
        <div className="gl-sidebar-header">
          <button
            type="button"
            className="gl-brand"
            onClick={onOpenLanding}
            title="View Product Tour & Landing Page"
            style={{
              background: 'transparent',
              border: 0,
              padding: 0,
              cursor: onOpenLanding ? 'pointer' : 'default',
              textAlign: 'left',
            }}
          >
            <div className="gl-brand-mark" aria-hidden="true">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
                <circle cx="12" cy="12" r="9" stroke="#FA2D48" strokeWidth="1.75" strokeOpacity="0.9" />
                <circle cx="12" cy="12" r="5" stroke="#FF5630" strokeWidth="1.75" strokeOpacity="0.9" />
                <circle cx="12" cy="12" r="2" fill="#818CF8" />
                <path d="M18.4 5.6L14 10" stroke="#F1F5F9" strokeWidth="1.6" strokeLinecap="round" />
              </svg>
            </div>
            <div className="gl-brand-text">
              <span className="gl-brand-name">GravityList</span>
              <span className="gl-brand-sub">Unified Music Hub</span>
            </div>
          </button>
          <button
            id="btn-toggle-sidebar"
            type="button"
            className="gl-collapse-btn"
            onClick={onToggleCollapse}
            title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          >
            {collapsed ? <ChevronRight size={15} /> : <ChevronLeft size={15} />}
          </button>
        </div>

        <nav className="gl-nav">
          <div className="gl-nav-section-label">Command Center</div>
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                id={`nav-${item.id}`}
                type="button"
                aria-current={active ? 'page' : undefined}
                className={`gl-nav-item ${active ? 'is-active' : ''} ${item.isAnalytics ? 'nav-analytics' : ''}`}
                onClick={() => onSelectTab(item.id)}
                title={collapsed ? item.label : undefined}
              >
                <Icon size={17} />
                <span className="gl-nav-label">{item.label}</span>
                {item.id === 'connections' && (
                  <span className="gl-nav-badge">{connectedCount}/2</span>
                )}
                {item.id === 'stats' && <span className="gl-nav-badge">PH</span>}
              </button>
            );
          })}
        </nav>

        <div className="gl-sidebar-footer">
          <button
            id="btn-sidebar-zeropii"
            type="button"
            className="gl-pii-pill"
            onClick={() => onSelectTab('connections')}
            title="Zero-PII pseudonymous identity & pre-computed cache status"
          >
            <span className="gl-pii-dot" />
            <span className="gl-sidebar-footer-expanded" style={{ minWidth: 0, flex: 1 }}>
              <span className="gl-pii-id">{shortAnon}</span>
              <span className="gl-pii-meta tabular">
                Zero-PII • {cacheLatencyMs.toFixed(1)}ms cache
              </span>
            </span>
            {!collapsed && <ShieldCheck size={14} color="#34d399" />}
          </button>
        </div>
      </aside>

      {/* Mobile top strip navigation */}
      <nav className="gl-mobile-nav" aria-label="Mobile navigation">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              aria-current={active ? 'page' : undefined}
              className={`gl-seg-btn ${active ? 'is-active' : ''}`}
              onClick={() => onSelectTab(item.id)}
            >
              <Icon size={14} />
              <span>{item.shortLabel}</span>
            </button>
          );
        })}
      </nav>
    </>
  );
};
