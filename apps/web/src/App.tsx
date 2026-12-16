import { useEffect, useMemo, useState, type FormEvent } from 'react';

type Role = 'member' | 'workspace_admin';

type User = {
    id: string;
    email: string;
    name: string;
    role: Role;
};

type DemoState = {
    cloudflareAvailable: boolean;
    tenantName: string;
};

type Brand = {
    slug: string;
    brand: string;
    ownerName: string;
    isExample: boolean;
    domains: string[];
    ownedByYou: boolean;
};

type BrandDomainStatus = 'pending_ownership' | 'verified' | 'active';

type BrandDomain = {
    domain: string;
    brandSlug: string;
    status: BrandDomainStatus;
    verificationToken: string;
    verificationMethod: string | null;
    verifiedAt: string | null;
    zone: string | null;
    domainSource: 'workspace_subdomain';
    dnsMode: 'managed';
    isApex: boolean;
    verificationName: string;
    pagesStatus: 'pending' | 'active';
};

type WorkspaceDomainOption = {
    domain: string;
    isDefault: boolean;
    status: 'pending' | 'active';
    importStatus: 'pending' | 'imported';
    usable: boolean;
};

type BrandDomainsResponse = {
    brand: Brand;
    domains: BrandDomain[];
    workspaceDomains: WorkspaceDomainOption[];
};

type WorkspaceDomainAllocation = {
    domain: string;
    brandSlug: string;
    brand: string;
    status: BrandDomainStatus;
    verificationMethod: string | null;
    verifiedAt: string | null;
};

type WorkspaceDomainView = {
    zone: string;
    tenantId: string;
    status: 'pending' | 'active';
    isDefault: boolean;
    verificationStatus: 'pending' | 'verified';
    verificationToken: string;
    verificationMethod: string | null;
    verifiedAt: string | null;
    inventoryStatus: 'pending' | 'captured';
    importStatus: 'pending' | 'imported';
    createdAt: string;
    verified: boolean;
    usable: boolean;
    allocations: WorkspaceDomainAllocation[];
};

type AuditEvent = {
    id: string;
    at: string;
    actor: string;
    action: string;
    target: string;
    detail: Record<string, unknown>;
};

type AllocationResult = {
    domain: string;
    verificationToken: string | null;
    status: BrandDomainStatus;
    verificationMethod: string | null;
    verifiedAt: string | null;
    verificationWarning: string | null;
};

type VerificationResult = {
    domain: string;
    status: BrandDomainStatus;
    verificationMethod: string | null;
    verifiedAt: string | null;
    verificationWarning: string | null;
};

type View = 'brands' | 'workspace' | 'activity';
type BrandTab = 'domains' | 'overview';

const DEMO_ACCOUNTS = [
    {
        label: 'Sign in as demo owner',
        email: 'owner@demo.test',
        password: 'demo-owner',
        hint: 'Allocate subdomains for owned brands',
    },
    {
        label: 'Sign in as demo admin',
        email: 'admin@demo.test',
        password: 'demo-admin',
        hint: 'Toggle Cloudflare and reset the demo',
    },
];

async function api<T>(url: string, options: RequestInit = {}): Promise<T> {
    const headers = new Headers(options.headers);
    if (options.body !== undefined && !headers.has('Content-Type')) {
        headers.set('Content-Type', 'application/json');
    }
    const response = await fetch(url, {
        credentials: 'same-origin',
        ...options,
        headers,
    });
    const payload = (await response.json().catch(() => ({}))) as {
        error?: string;
    };
    if (!response.ok) {
        throw new Error(payload.error ?? `Request failed with status ${response.status}.`);
    }
    return payload as T;
}

function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : 'Something went wrong.';
}

function formatDate(value: string | null): string {
    if (!value) return 'Not verified yet';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return value;
    return date.toLocaleString(undefined, {
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
    });
}

function statusLabel(status: BrandDomainStatus): string {
    if (status === 'active') return 'Active';
    if (status === 'verified') return 'Verified';
    return 'Pending ownership';
}

function statusClass(status: BrandDomainStatus): string {
    if (status === 'active') return 'badge badge-success';
    if (status === 'verified') return 'badge badge-info';
    return 'badge badge-warning';
}

function actionLabel(action: string): string {
    const labels: Record<string, string> = {
        'domain.allocated': 'Subdomain allocated',
        'domain.allocation_pending': 'Subdomain saved as pending',
        'domain.verified': 'Subdomain verified',
        'demo.cloudflare_enabled': 'Cloudflare enabled',
        'demo.cloudflare_disabled': 'Cloudflare disabled',
        'demo.reset': 'Demo reset',
    };
    return labels[action] ?? action;
}

function initiatorClass(initiator: string): string {
    if (initiator === 'admin') return 'avatar avatar-admin';
    if (initiator === 'owner') return 'avatar avatar-owner';
    if (initiator === 'visitor') return 'avatar avatar-visitor';
    return 'avatar';
}

export default function App() {
    const [user, setUser] = useState<User | null>(null);
    const [demoState, setDemoState] = useState<DemoState>({
        cloudflareAvailable: true,
        tenantName: 'Demo Workspace',
    });
    const [brands, setBrands] = useState<Brand[]>([]);
    const [selectedSlug, setSelectedSlug] = useState('');
    const [brandData, setBrandData] = useState<BrandDomainsResponse | null>(null);
    const [workspaceDomains, setWorkspaceDomains] = useState<WorkspaceDomainView[]>([]);
    const [audit, setAudit] = useState<AuditEvent[]>([]);
    const [view, setView] = useState<View>('brands');
    const [brandTab, setBrandTab] = useState<BrandTab>('domains');
    const [workspaceInput, setWorkspaceInput] = useState('');
    const [loading, setLoading] = useState(true);
    const [busy, setBusy] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [notice, setNotice] = useState<string | null>(null);
    const [showLogin, setShowLogin] = useState(false);
    const [loginEmail, setLoginEmail] = useState('owner@demo.test');
    const [loginPassword, setLoginPassword] = useState('demo-owner');

    const isAdmin = user?.role === 'workspace_admin';
    const canManageSelectedBrand =
        Boolean(user) &&
        Boolean(brandData) &&
        (isAdmin || Boolean(brandData?.brand.ownedByYou));
    const selectedBrand = brandData?.brand ?? null;
    const usableWorkspaceDomains = useMemo(
        () => brandData?.workspaceDomains.filter(domain => domain.usable) ?? [],
        [brandData]
    );

    useEffect(() => {
        if (!notice) return;
        const timeout = window.setTimeout(() => setNotice(null), 4500);
        return () => window.clearTimeout(timeout);
    }, [notice]);

    async function fetchBrandDomains(slug: string): Promise<BrandDomainsResponse> {
        return api<BrandDomainsResponse>(
            `/api/brands/${encodeURIComponent(slug)}/domains`
        );
    }

    function syncWorkspaceInput(data: BrandDomainsResponse | null, current: string): string {
        if (!data) return '';
        const usable = data.workspaceDomains.filter(domain => domain.usable);
        if (usable.some(domain => domain.domain === current)) return current;
        return usable[0]?.domain ?? '';
    }

    async function refreshAll(preferredSlug = selectedSlug) {
        setError(null);
        try {
            const [meResult, state, brandsResult, workspaceResult] = await Promise.all([
                api<{ user: User | null }>('/api/auth/me'),
                api<DemoState>('/api/demo/state'),
                api<{ brands: Brand[] }>('/api/brands'),
                api<{ domains: WorkspaceDomainView[] }>('/api/workspace/domains'),
            ]);

            setUser(meResult.user);
            setDemoState(state);
            setBrands(brandsResult.brands);
            setWorkspaceDomains(workspaceResult.domains);

            const nextSlug = brandsResult.brands.some(brand => brand.slug === preferredSlug)
                ? preferredSlug
                : brandsResult.brands[0]?.slug ?? '';
            setSelectedSlug(nextSlug);

            const nextBrandData = nextSlug ? await fetchBrandDomains(nextSlug) : null;
            setBrandData(nextBrandData);
            setWorkspaceInput(current =>
                syncWorkspaceInput(nextBrandData, current)
            );

            if (meResult.user) {
                const auditResult = await api<{ events: AuditEvent[] }>('/api/audit');
                setAudit(auditResult.events);
            } else {
                setAudit([]);
            }
        } catch (caught) {
            setError(errorMessage(caught));
        }
    }

    async function refreshAfterMutation(slug = selectedSlug) {
        const [state, workspaceResult, nextBrandData, auditResult] = await Promise.all([
            api<DemoState>('/api/demo/state'),
            api<{ domains: WorkspaceDomainView[] }>('/api/workspace/domains'),
            slug ? fetchBrandDomains(slug) : Promise.resolve(null),
            user ? api<{ events: AuditEvent[] }>('/api/audit') : Promise.resolve(null),
        ]);
        setDemoState(state);
        setWorkspaceDomains(workspaceResult.domains);
        if (nextBrandData) {
            setBrandData(nextBrandData);
            setWorkspaceInput(current => syncWorkspaceInput(nextBrandData, current));
        }
        if (auditResult) setAudit(auditResult.events);
    }

    useEffect(() => {
        let active = true;
        async function boot() {
            setLoading(true);
            await refreshAll('');
            if (active) setLoading(false);
        }
        void boot();
        return () => {
            active = false;
        };
        // Initial load only; later refreshes are explicit after mutations.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    async function handleSelectBrand(slug: string) {
        setSelectedSlug(slug);
        setError(null);
        setBusy(`brand:${slug}`);
        try {
            const data = await fetchBrandDomains(slug);
            setBrandData(data);
            setWorkspaceInput(current => syncWorkspaceInput(data, current));
        } catch (caught) {
            setError(errorMessage(caught));
        } finally {
            setBusy(null);
        }
    }

    async function handleLogin(email: string, password: string) {
        setBusy('login');
        setError(null);
        try {
            await api<{ user: User }>('/api/auth/login', {
                method: 'POST',
                body: JSON.stringify({ email, password }),
            });
            setShowLogin(false);
            setNotice('Signed in to the local demo.');
            await refreshAll();
        } catch (caught) {
            setError(errorMessage(caught));
        } finally {
            setBusy(null);
        }
    }

    async function handleLoginSubmit(event: FormEvent) {
        event.preventDefault();
        await handleLogin(loginEmail, loginPassword);
    }

    async function handleLogout() {
        setBusy('logout');
        setError(null);
        try {
            await api<{ ok: boolean }>('/api/auth/logout', { method: 'POST' });
            setNotice('Signed out. You are browsing as a read-only visitor.');
            await refreshAll();
        } catch (caught) {
            setError(errorMessage(caught));
        } finally {
            setBusy(null);
        }
    }

    async function handleAllocate(event: FormEvent) {
        event.preventDefault();
        if (!selectedSlug || !workspaceInput) return;
        setBusy('allocate');
        setError(null);
        try {
            const result = await api<AllocationResult>(
                `/api/brands/${encodeURIComponent(selectedSlug)}/domains/workspace`,
                {
                    method: 'POST',
                    body: JSON.stringify({ workspaceDomain: workspaceInput }),
                }
            );
            if (result.verificationWarning) {
                setNotice(result.verificationWarning);
            } else {
                setNotice(
                    `${result.domain} is live with managed DNS verification.`
                );
            }
            await refreshAfterMutation();
        } catch (caught) {
            setError(errorMessage(caught));
        } finally {
            setBusy(null);
        }
    }

    async function handleVerify(domain: string) {
        if (!selectedSlug) return;
        setBusy(`verify:${domain}`);
        setError(null);
        try {
            const result = await api<VerificationResult>(
                `/api/brands/${encodeURIComponent(selectedSlug)}/domains/${encodeURIComponent(domain)}/verify`,
                { method: 'POST' }
            );
            setNotice(
                result.status === 'active'
                    ? `${result.domain} is now verified and active.`
                    : 'Verification did not complete yet. Check the Cloudflare demo control.'
            );
            await refreshAfterMutation();
        } catch (caught) {
            setError(errorMessage(caught));
        } finally {
            setBusy(null);
        }
    }

    async function handleToggleCloudflare() {
        setBusy('cloudflare');
        setError(null);
        try {
            const nextAvailable = !demoState.cloudflareAvailable;
            await api<DemoState>('/api/demo/cloudflare', {
                method: 'PATCH',
                body: JSON.stringify({ available: nextAvailable }),
            });
            setNotice(
                nextAvailable
                    ? 'Cloudflare is available again. Pending subdomains can now be verified.'
                    : 'Cloudflare is unavailable. New allocations will fall back to pending ownership.'
            );
            await refreshAll();
        } catch (caught) {
            setError(errorMessage(caught));
        } finally {
            setBusy(null);
        }
    }

    async function handleResetDemo() {
        setBusy('reset');
        setError(null);
        try {
            await api<DemoState>('/api/demo/reset', { method: 'POST' });
            setNotice('Demo data and Cloudflare state were reset.');
            await refreshAll('');
        } catch (caught) {
            setError(errorMessage(caught));
        } finally {
            setBusy(null);
        }
    }

    const previewHostname =
        selectedSlug && workspaceInput
            ? `${selectedSlug}.${workspaceInput}`
            : selectedSlug
              ? `${selectedSlug}.workspace`
              : 'brand.workspace';

    return (
        <div className="app-shell">
            <header className="topbar">
                <div className="topbar-inner">
                    <div className="brand-lockup">
                        <div className="logo-mark" aria-hidden="true">
                            SF
                        </div>
                        <div>
                            <div className="brand-name">SiteForge</div>
                            <div className="brand-edition">Public Portfolio Edition</div>
                        </div>
                    </div>

                    <div className="topbar-status">
                        <span className="pill pill-neutral">
                            {demoState.tenantName}
                        </span>
                        <button
                            type="button"
                            className="pill pill-button"
                            onClick={() => setShowLogin(value => !value)}
                            aria-expanded={showLogin}
                        >
                            {user ? (
                                <>
                                    <span className="status-dot status-dot-online" />
                                    {user.name}
                                </>
                            ) : (
                                <>
                                    <span className="status-dot status-dot-visitor" />
                                    Visitor mode
                                </>
                            )}
                        </button>
                        {user ? (
                            <button
                                type="button"
                                className="button button-ghost button-small"
                                onClick={() => void handleLogout()}
                                disabled={busy !== null}
                            >
                                Sign out
                            </button>
                        ) : (
                            <button
                                type="button"
                                className="button button-primary button-small"
                                onClick={() => setShowLogin(true)}
                            >
                                Sign in
                            </button>
                        )}
                    </div>
                </div>

                {showLogin && (
                    <div className="login-drawer">
                        <div className="login-drawer-inner">
                            <div>
                                <h2 className="section-title">Local demo accounts</h2>
                                <p className="muted">
                                    These are synthetic, pre-seeded accounts. No real
                                    credentials are used in this demo.
                                </p>
                                <div className="demo-account-grid">
                                    {DEMO_ACCOUNTS.map(account => (
                                        <button
                                            key={account.email}
                                            type="button"
                                            className="demo-account"
                                            disabled={busy !== null}
                                            onClick={() => {
                                                setLoginEmail(account.email);
                                                setLoginPassword(account.password);
                                                void handleLogin(
                                                    account.email,
                                                    account.password
                                                );
                                            }}
                                        >
                                            <strong>{account.label}</strong>
                                            <span>{account.hint}</span>
                                            <code>
                                                {account.email} / {account.password}
                                            </code>
                                        </button>
                                    ))}
                                </div>
                            </div>
                            <form className="login-form" onSubmit={handleLoginSubmit}>
                                <h2 className="section-title">Or enter credentials</h2>
                                <label>
                                    Email
                                    <input
                                        type="email"
                                        value={loginEmail}
                                        onChange={event =>
                                            setLoginEmail(event.target.value)
                                        }
                                        autoComplete="username"
                                        required
                                    />
                                </label>
                                <label>
                                    Password
                                    <input
                                        type="password"
                                        value={loginPassword}
                                        onChange={event =>
                                            setLoginPassword(event.target.value)
                                        }
                                        autoComplete="current-password"
                                        required
                                    />
                                </label>
                                <button
                                    type="submit"
                                    className="button button-primary"
                                    disabled={busy !== null}
                                >
                                    {busy === 'login' ? 'Signing in...' : 'Sign in'}
                                </button>
                            </form>
                        </div>
                    </div>
                )}
            </header>

            <div className="demo-bar">
                <div className="demo-bar-inner">
                    <div className="demo-control">
                        <span className="demo-control-label">Cloudflare provider</span>
                        <span
                            className={
                                demoState.cloudflareAvailable
                                    ? 'status-chip status-chip-online'
                                    : 'status-chip status-chip-offline'
                            }
                        >
                            <span className="status-dot status-dot-online" />
                            {demoState.cloudflareAvailable
                                ? 'Available'
                                : 'Unavailable'}
                        </span>
                    </div>
                    <button
                        type="button"
                        className="button button-ghost button-small"
                        onClick={() => void handleToggleCloudflare()}
                        disabled={busy !== null || !isAdmin}
                        title={
                            isAdmin
                                ? 'Toggle the in-memory fake Cloudflare provider'
                                : 'Sign in as demo admin to change this'
                        }
                    >
                        {demoState.cloudflareAvailable
                            ? 'Simulate outage'
                            : 'Restore Cloudflare'}
                    </button>
                    <span className="demo-bar-divider" />
                    <button
                        type="button"
                        className="button button-ghost button-small"
                        onClick={() => void handleResetDemo()}
                        disabled={busy !== null || !isAdmin}
                        title={
                            isAdmin
                                ? 'Reset brands, domains, audit log, and the fake provider'
                                : 'Sign in as demo admin to reset the demo'
                        }
                    >
                        Reset demo
                    </button>
                    <span className="demo-bar-note">
                        {isAdmin
                            ? 'Admin controls active'
                            : 'Read-only visitor view. Fake provider only; no real Cloudflare calls.'}
                    </span>
                </div>
            </div>

            <main className="page">
                {!user && (
                    <div className="banner banner-info">
                        <strong>You are exploring as a visitor.</strong>{' '}
                        All data is read-only. Sign in as the demo owner to allocate a
                        workspace subdomain, or as the demo admin to toggle Cloudflare
                        and reset the demo.
                    </div>
                )}
                {error && (
                    <div className="banner banner-error" role="alert">
                        <span>{error}</span>
                        <button
                            type="button"
                            className="banner-dismiss"
                            onClick={() => setError(null)}
                            aria-label="Dismiss error"
                        >
                            Dismiss
                        </button>
                    </div>
                )}
                {notice && (
                    <div className="banner banner-success" role="status">
                        <span>{notice}</span>
                        <button
                            type="button"
                            className="banner-dismiss"
                            onClick={() => setNotice(null)}
                            aria-label="Dismiss notice"
                        >
                            Dismiss
                        </button>
                    </div>
                )}

                <section className="hero">
                    <div>
                        <p className="eyebrow">Workspace domains</p>
                        <h1>Let brand owners claim their own subdomain.</h1>
                        <p className="hero-copy">
                            A focused slice of SiteForge: readiness checks, DNS
                            preflight, managed verification, conflict safety, and a
                            clear pending path when the provider is unavailable.
                        </p>
                    </div>
                    <div className="hero-stats">
                        <div className="stat-card">
                            <span className="stat-value">{brands.length}</span>
                            <span className="stat-label">Seeded brands</span>
                        </div>
                        <div className="stat-card">
                            <span className="stat-value">
                                {workspaceDomains.length}
                            </span>
                            <span className="stat-label">Workspace domains</span>
                        </div>
                        <div className="stat-card">
                            <span className="stat-value">
                                {workspaceDomains.reduce(
                                    (total, domain) =>
                                        total + domain.allocations.length,
                                    0
                                )}
                            </span>
                            <span className="stat-label">Subdomains allocated</span>
                        </div>
                    </div>
                </section>

                <nav className="view-tabs" aria-label="Demo views">
                    <button
                        type="button"
                        className={view === 'brands' ? 'view-tab active' : 'view-tab'}
                        onClick={() => setView('brands')}
                    >
                        Brands
                    </button>
                    <button
                        type="button"
                        className={
                            view === 'workspace' ? 'view-tab active' : 'view-tab'
                        }
                        onClick={() => setView('workspace')}
                    >
                        Workspace domains
                    </button>
                    <button
                        type="button"
                        className={view === 'activity' ? 'view-tab active' : 'view-tab'}
                        onClick={() => setView('activity')}
                    >
                        Activity
                        {audit.length > 0 && (
                            <span className="tab-count">{audit.length}</span>
                        )}
                    </button>
                </nav>

                {loading ? (
                    <div className="loading-card">Loading demo data...</div>
                ) : view === 'brands' ? (
                    <section className="brands-layout">
                        <aside className="panel brand-list-panel">
                            <div className="panel-heading">
                                <div>
                                    <p className="eyebrow">Brand selector</p>
                                    <h2>Tenant brands</h2>
                                </div>
                                <span className="pill pill-neutral">
                                    {brands.length} total
                                </span>
                            </div>
                            <div className="brand-list">
                                {brands.map(brand => {
                                    const active = brand.slug === selectedSlug;
                                    return (
                                        <button
                                            key={brand.slug}
                                            type="button"
                                            className={
                                                active
                                                    ? 'brand-item active'
                                                    : 'brand-item'
                                            }
                                            onClick={() =>
                                                void handleSelectBrand(brand.slug)
                                            }
                                            disabled={busy === `brand:${brand.slug}`}
                                        >
                                            <span className="brand-avatar">
                                                {brand.brand.slice(0, 1)}
                                            </span>
                                            <span className="brand-item-copy">
                                                <strong>{brand.brand}</strong>
                                                <span>
                                                    {brand.slug}.demo-workspace.test
                                                </span>
                                            </span>
                                            <span className="brand-domain-count">
                                                {brand.domains.length}
                                            </span>
                                        </button>
                                    );
                                })}
                            </div>
                            <div className="aside-note">
                                <strong>Demo data is synthetic.</strong>
                                <p>
                                    All hosts use <code>.test</code> names and the
                                    provider is an in-memory fake. No real DNS or
                                    Cloudflare account is touched.
                                </p>
                            </div>
                        </aside>

                        <div className="brand-detail">
                            {selectedBrand ? (
                                <>
                                    <div className="panel brand-header-panel">
                                        <div className="brand-header-main">
                                            <div className="brand-avatar brand-avatar-large">
                                                {selectedBrand.brand.slice(0, 1)}
                                            </div>
                                            <div>
                                                <div className="brand-title-row">
                                                    <h2>{selectedBrand.brand}</h2>
                                                    <code className="slug-code">
                                                        {selectedBrand.slug}
                                                    </code>
                                                </div>
                                                <p className="muted">
                                                    Owned by {selectedBrand.ownerName}
                                                    {selectedBrand.ownedByYou &&
                                                        ' (you)'}
                                                </p>
                                            </div>
                                        </div>
                                        <div className="brand-tabs">
                                            <button
                                                type="button"
                                                className={
                                                    brandTab === 'domains'
                                                        ? 'subtab active'
                                                        : 'subtab'
                                                }
                                                onClick={() => setBrandTab('domains')}
                                            >
                                                Domains
                                                <span className="tab-count">
                                                    {brandData?.domains.length ?? 0}
                                                </span>
                                            </button>
                                            <button
                                                type="button"
                                                className={
                                                    brandTab === 'overview'
                                                        ? 'subtab active'
                                                        : 'subtab'
                                                }
                                                onClick={() => setBrandTab('overview')}
                                            >
                                                Overview
                                            </button>
                                        </div>
                                    </div>

                                    {brandTab === 'overview' ? (
                                        <div className="panel">
                                            <div className="panel-heading">
                                                <div>
                                                    <p className="eyebrow">
                                                        Brand snapshot
                                                    </p>
                                                    <h2>Attached domains</h2>
                                                </div>
                                            </div>
                                            {selectedBrand.domains.length === 0 ? (
                                                <div className="empty-state">
                                                    <strong>
                                                        No domains attached yet.
                                                    </strong>
                                                    <p>
                                                        Open the Domains tab to
                                                        allocate the first workspace
                                                        subdomain.
                                                    </p>
                                                </div>
                                            ) : (
                                                <ul className="plain-list">
                                                    {selectedBrand.domains.map(
                                                        domain => (
                                                            <li key={domain}>
                                                                <code>{domain}</code>
                                                            </li>
                                                        )
                                                    )}
                                                </ul>
                                            )}
                                        </div>
                                    ) : (
                                        <>
                                            <div className="panel allocate-panel">
                                                <div className="panel-heading">
                                                    <div>
                                                        <p className="eyebrow">
                                                            Self-serve flow
                                                        </p>
                                                        <h2>
                                                            Allocate a workspace
                                                            subdomain
                                                        </h2>
                                                    </div>
                                                    <span className="badge badge-info">
                                                        Managed DNS
                                                    </span>
                                                </div>
                                                <p className="muted panel-copy">
                                                    Pick a ready workspace domain. The
                                                    API checks ownership, readiness,
                                                    and existing web records before
                                                    writing anything. The fake
                                                    Cloudflare provider then creates a
                                                    verification TXT record and a
                                                    proxied CNAME.
                                                </p>

                                                <form
                                                    className="allocate-form"
                                                    onSubmit={handleAllocate}
                                                >
                                                    <label className="field">
                                                        <span>Workspace domain</span>
                                                        <select
                                                            value={workspaceInput}
                                                            onChange={event =>
                                                                setWorkspaceInput(
                                                                    event.target.value
                                                                )
                                                            }
                                                            disabled={
                                                                !canManageSelectedBrand ||
                                                                usableWorkspaceDomains.length ===
                                                                    0 ||
                                                                busy !== null
                                                            }
                                                        >
                                                            {(
                                                                brandData?.workspaceDomains ??
                                                                []
                                                            ).map(domain => (
                                                                <option
                                                                    key={domain.domain}
                                                                    value={domain.domain}
                                                                    disabled={
                                                                        !domain.usable
                                                                    }
                                                                >
                                                                    {domain.domain}
                                                                    {domain.isDefault
                                                                        ? ' (default)'
                                                                        : ''}
                                                                    {domain.usable
                                                                        ? ''
                                                                        : ' - not ready'}
                                                                </option>
                                                            ))}
                                                        </select>
                                                    </label>

                                                    <div className="preview-box">
                                                        <span>Subdomain preview</span>
                                                        <code>{previewHostname}</code>
                                                    </div>

                                                    <button
                                                        type="submit"
                                                        className="button button-primary"
                                                        disabled={
                                                            busy !== null ||
                                                            !canManageSelectedBrand ||
                                                            !workspaceInput
                                                        }
                                                    >
                                                        {busy === 'allocate'
                                                            ? 'Running preflight...'
                                                            : 'Allocate subdomain'}
                                                    </button>
                                                </form>

                                                {!user && (
                                                    <p className="form-hint">
                                                        You are in read-only visitor
                                                        mode.{' '}
                                                        <button
                                                            type="button"
                                                            className="link-button"
                                                            onClick={() =>
                                                                setShowLogin(true)
                                                            }
                                                        >
                                                            Sign in as the demo owner
                                                        </button>{' '}
                                                        to try allocation.
                                                    </p>
                                                )}
                                                {user &&
                                                    !canManageSelectedBrand && (
                                                        <p className="form-hint">
                                                            Only the brand owner or a
                                                            workspace admin can manage
                                                            this brand.
                                                        </p>
                                                    )}
                                            </div>

                                            <div className="panel">
                                                <div className="panel-heading">
                                                    <div>
                                                        <p className="eyebrow">
                                                            Domains
                                                        </p>
                                                        <h2>
                                                            Brand domains and
                                                            verification state
                                                        </h2>
                                                    </div>
                                                    <span className="pill pill-neutral">
                                                        {brandData?.domains.length ?? 0}{' '}
                                                        attached
                                                    </span>
                                                </div>

                                                {(brandData?.domains.length ?? 0) ===
                                                0 ? (
                                                    <div className="empty-state">
                                                        <strong>
                                                            No domains on this brand yet.
                                                        </strong>
                                                        <p>
                                                            Choose a ready workspace
                                                            domain above and allocate
                                                            a subdomain.
                                                        </p>
                                                    </div>
                                                ) : (
                                                    <div className="domain-list">
                                                        {brandData?.domains.map(
                                                            domain => (
                                                                <article
                                                                    key={domain.domain}
                                                                    className="domain-card"
                                                                >
                                                                    <div className="domain-card-top">
                                                                        <div>
                                                                            <div className="domain-name-row">
                                                                                <h3>
                                                                                    {
                                                                                        domain.domain
                                                                                    }
                                                                                </h3>
                                                                                <span
                                                                                    className={statusClass(
                                                                                        domain.status
                                                                                    )}
                                                                                >
                                                                                    {statusLabel(
                                                                                        domain.status
                                                                                    )}
                                                                                </span>
                                                                            </div>
                                                                            <p className="muted">
                                                                                Source: workspace
                                                                                subdomain
                                                                                {domain.zone
                                                                                    ? ` in ${domain.zone}`
                                                                                    : ''}
                                                                                {domain.isApex
                                                                                    ? ' - apex domain'
                                                                                    : ''}
                                                                            </p>
                                                                        </div>
                                                                        {domain.status ===
                                                                            'pending_ownership' &&
                                                                            canManageSelectedBrand && (
                                                                                <button
                                                                                    type="button"
                                                                                    className="button button-secondary button-small"
                                                                                    onClick={() =>
                                                                                        void handleVerify(
                                                                                            domain.domain
                                                                                        )
                                                                                    }
                                                                                    disabled={
                                                                                        busy !==
                                                                                        null
                                                                                    }
                                                                                >
                                                                                    {busy ===
                                                                                    `verify:${domain.domain}`
                                                                                        ? 'Verifying...'
                                                                                        : 'Verify now'}
                                                                                </button>
                                                                            )}
                                                                    </div>

                                                                    <dl className="domain-meta">
                                                                        <div>
                                                                            <dt>
                                                                                Verification
                                                                                method
                                                                            </dt>
                                                                            <dd>
                                                                                {domain.verificationMethod ??
                                                                                    'Pending'}
                                                                            </dd>
                                                                        </div>
                                                                        <div>
                                                                            <dt>
                                                                                Pages status
                                                                            </dt>
                                                                            <dd>
                                                                                <span
                                                                                    className={
                                                                                        domain.pagesStatus ===
                                                                                        'active'
                                                                                            ? 'badge badge-success'
                                                                                            : 'badge badge-warning'
                                                                                    }
                                                                                >
                                                                                    {
                                                                                        domain.pagesStatus
                                                                                    }
                                                                                </span>
                                                                            </dd>
                                                                        </div>
                                                                        <div>
                                                                            <dt>
                                                                                Verified
                                                                            </dt>
                                                                            <dd>
                                                                                {formatDate(
                                                                                    domain.verifiedAt
                                                                                )}
                                                                            </dd>
                                                                        </div>
                                                                    </dl>

                                                                    {domain.status ===
                                                                        'pending_ownership' && (
                                                                        <div className="verification-box">
                                                                            <div>
                                                                                <span>
                                                                                    TXT
                                                                                    record
                                                                                    name
                                                                                </span>
                                                                                <code>
                                                                                    {
                                                                                        domain.verificationName
                                                                                    }
                                                                                </code>
                                                                            </div>
                                                                            <div>
                                                                                <span>
                                                                                    Token
                                                                                </span>
                                                                                <code>
                                                                                    {
                                                                                        domain.verificationToken
                                                                                    }
                                                                                </code>
                                                                            </div>
                                                                            <p>
                                                                                Restore
                                                                                Cloudflare
                                                                                in the
                                                                                demo
                                                                                bar,
                                                                                then
                                                                                choose
                                                                                Verify
                                                                                now. If
                                                                                a
                                                                                conflicting
                                                                                A,
                                                                                AAAA, or
                                                                                CNAME
                                                                                record
                                                                                exists,
                                                                                verification
                                                                                returns
                                                                                a
                                                                                409
                                                                                and
                                                                                leaves
                                                                                the
                                                                                domain
                                                                                pending.
                                                                            </p>
                                                                        </div>
                                                                    )}
                                                                </article>
                                                            )
                                                        )}
                                                    </div>
                                                )}
                                            </div>
                                        </>
                                    )}
                                </>
                            ) : (
                                <div className="panel empty-state">
                                    <strong>No brands available.</strong>
                                    <p>
                                        Try resetting the demo as the admin account.
                                    </p>
                                </div>
                            )}
                        </div>
                    </section>
                ) : view === 'workspace' ? (
                    <section className="panel">
                        <div className="panel-heading">
                            <div>
                                <p className="eyebrow">Workspace layer</p>
                                <h2>Workspace domains</h2>
                            </div>
                            <span className="pill pill-neutral">
                                {workspaceDomains.length} configured
                            </span>
                        </div>
                        <p className="muted panel-copy">
                            Only verified, active, and imported workspace domains can
                            host brand subdomains. Pending import domains stay
                            visible here but are rejected by allocation with a
                            conflict response.
                        </p>
                        <div className="workspace-grid">
                            {workspaceDomains.map(domain => (
                                <article
                                    key={domain.zone}
                                    className="workspace-card"
                                >
                                    <div className="domain-card-top">
                                        <div>
                                            <div className="domain-name-row">
                                                <h3>{domain.zone}</h3>
                                                {domain.isDefault && (
                                                    <span className="badge badge-info">
                                                        Default
                                                    </span>
                                                )}
                                            </div>
                                            <p className="muted">
                                                Added{' '}
                                                {formatDate(domain.createdAt)}
                                            </p>
                                        </div>
                                        <span
                                            className={
                                                domain.usable
                                                    ? 'badge badge-success'
                                                    : 'badge badge-warning'
                                            }
                                        >
                                            {domain.usable
                                                ? 'Usable'
                                                : 'Not ready'}
                                        </span>
                                    </div>
                                    <dl className="domain-meta">
                                        <div>
                                            <dt>Verification</dt>
                                            <dd>
                                                <span
                                                    className={
                                                        domain.verified
                                                            ? 'badge badge-success'
                                                            : 'badge badge-warning'
                                                    }
                                                >
                                                    {domain.verificationStatus}
                                                </span>
                                            </dd>
                                        </div>
                                        <div>
                                            <dt>Zone status</dt>
                                            <dd>{domain.status}</dd>
                                        </div>
                                        <div>
                                            <dt>Import</dt>
                                            <dd>{domain.importStatus}</dd>
                                        </div>
                                    </dl>
                                    <div className="allocation-list">
                                        <h4>
                                            Brand allocations (
                                            {domain.allocations.length})
                                        </h4>
                                        {domain.allocations.length === 0 ? (
                                            <p className="muted">
                                                No subdomains allocated from this
                                                workspace domain.
                                            </p>
                                        ) : (
                                            domain.allocations.map(allocation => (
                                                <div
                                                    key={allocation.domain}
                                                    className="allocation-row"
                                                >
                                                    <div>
                                                        <code>
                                                            {allocation.domain}
                                                        </code>
                                                        <span>
                                                            {allocation.brand} (
                                                            {allocation.brandSlug})
                                                        </span>
                                                    </div>
                                                    <span
                                                        className={statusClass(
                                                            allocation.status
                                                        )}
                                                    >
                                                        {statusLabel(
                                                            allocation.status
                                                        )}
                                                    </span>
                                                </div>
                                            ))
                                        )}
                                    </div>
                                </article>
                            ))}
                        </div>
                    </section>
                ) : (
                    <section className="panel">
                        <div className="panel-heading">
                            <div>
                                <p className="eyebrow">Audit trail</p>
                                <h2>Recent activity</h2>
                            </div>
                            <span className="pill pill-neutral">
                                {audit.length} events
                            </span>
                        </div>
                        {!user ? (
                            <div className="empty-state">
                                <strong>Activity is available to signed-in demo users.</strong>
                                <p>
                                    Sign in with either demo account to inspect
                                    allocation, verification, provider, and reset
                                    events.
                                </p>
                            </div>
                        ) : audit.length === 0 ? (
                            <div className="empty-state">
                                <strong>No activity yet.</strong>
                                <p>
                                    Allocate a subdomain or toggle Cloudflare to
                                    generate audit events.
                                </p>
                            </div>
                        ) : (
                            <ol className="activity-list">
                                {audit.map(event => {
                                    const initiator =
                                        event.actor.split('@')[0] ?? 'user';
                                    return (
                                        <li key={event.id} className="activity-item">
                                            <span
                                                className={initiatorClass(initiator)}
                                            >
                                                {initiator.slice(0, 1).toUpperCase()}
                                            </span>
                                            <div className="activity-copy">
                                                <div>
                                                    <strong>
                                                        {actionLabel(event.action)}
                                                    </strong>{' '}
                                                    <span className="muted">
                                                        by {event.actor}
                                                    </span>
                                                </div>
                                                <code>{event.target}</code>
                                                {Object.keys(event.detail).length >
                                                    0 && (
                                                    <span className="activity-detail">
                                                        {Object.entries(event.detail)
                                                            .filter(
                                                                ([, value]) =>
                                                                    value !== null &&
                                                                    value !== undefined &&
                                                                    value !== ''
                                                            )
                                                            .map(
                                                                ([key, value]) =>
                                                                    `${key}: ${
                                                                        typeof value ===
                                                                        'string'
                                                                            ? value
                                                                            : JSON.stringify(
                                                                                  value
                                                                              )
                                                                    }`
                                                            )
                                                            .join(' | ')}
                                                    </span>
                                                )}
                                            </div>
                                            <time className="activity-time">
                                                {formatDate(event.at)}
                                            </time>
                                        </li>
                                    );
                                })}
                            </ol>
                        )}
                    </section>
                )}
            </main>

            <footer className="footer">
                <div className="footer-inner">
                    <span>
                        SiteForge - Public Portfolio Edition. Synthetic demo data
                        only.
                    </span>
                    <span>
                        In-memory store / fake Cloudflare provider / no real DNS
                        changes
                    </span>
                </div>
            </footer>
        </div>
    );
}
