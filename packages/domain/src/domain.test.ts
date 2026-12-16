import assert from 'node:assert/strict';
import test from 'node:test';
import { DomainError, isApexDomain } from './domains.js';
import { DomainService } from './service.js';
import { DemoStore, actorFromUser } from './store.js';

function setup() {
    const store = new DemoStore();
    const service = new DomainService(store);
    const owner = actorFromUser(service.authenticate('owner@demo.test', 'demo-owner'));
    const admin = actorFromUser(service.authenticate('admin@demo.test', 'demo-admin'));
    assert.ok(owner);
    assert.ok(admin);
    return { store, service, owner, admin };
}

test('seeded users authenticate with local demo credentials', () => {
    const { service, owner, admin } = setup();
    assert.equal(owner?.email, 'owner@demo.test');
    assert.equal(owner?.role, 'member');
    assert.equal(admin?.email, 'admin@demo.test');
    assert.equal(admin?.role, 'workspace_admin');
    assert.equal(service.authenticate('owner@demo.test', 'wrong'), null);
});

test('visitor sees seeded brands and usable workspace domains read-only', () => {
    const { service } = setup();
    const brands = service.listBrands(null);
    assert.deepEqual(
        brands.map(brand => brand.slug),
        ['demo-shop', 'blocked-shop', 'existing-shop']
    );
    assert.equal(brands[0]?.ownedByYou, false);

    const domains = service.getWorkspaceDomains(null);
    assert.equal(domains[0]?.zone, 'demo-workspace.test');
    assert.equal(domains[0]?.usable, true);
    assert.equal(domains[0]?.allocations.length, 1);
    assert.equal(domains[1]?.zone, 'pending-workspace.test');
    assert.equal(domains[1]?.usable, false);
});

test('owner allocates a workspace subdomain and managed Cloudflare records are created', async () => {
    const { store, service, owner } = setup();
    const result = await service.allocateWorkspaceSubdomain(
        owner,
        'demo-shop',
        'demo-workspace.test'
    );

    assert.equal(result.domain, 'demo-shop.demo-workspace.test');
    assert.equal(result.status, 'active');
    assert.equal(result.verificationMethod, 'managed_zone');
    assert.equal(result.verificationToken, null);
    assert.ok(result.verifiedAt);

    const records = store.cloudflare.records.filter(
        record => record.name.includes('demo-shop.demo-workspace.test')
    );
    assert.ok(
        records.some(
            record =>
                record.type === 'TXT' &&
                record.name ===
                    '_siteforge-verification.demo-shop.demo-workspace.test'
        )
    );
    assert.ok(
        records.some(
            record =>
                record.type === 'CNAME' &&
                record.name === 'demo-shop.demo-workspace.test' &&
                record.content === 'demo-shop.pages.dev' &&
                record.proxied
        )
    );

    const brandDomains = service.getBrandDomains(owner, 'demo-shop');
    assert.equal(brandDomains.domains.length, 1);
    assert.equal(brandDomains.domains[0]?.status, 'active');
    assert.equal(
        brandDomains.domains[0]?.verificationName,
        '_siteforge-verification.demo-shop.demo-workspace.test'
    );

    const audit = service.getAudit(owner);
    assert.equal(audit[0]?.action, 'domain.allocated');
});

test('allocation is rejected with 409 when an existing A record conflicts, without partial writes', async () => {
    const { store, service, owner } = setup();
    const beforeRecords = store.cloudflare.records.length;
    const beforeDomains = store.brandDomains.length;

    await assert.rejects(
        () =>
            service.allocateWorkspaceSubdomain(
                owner,
                'blocked-shop',
                'demo-workspace.test'
            ),
        (error: unknown) =>
            error instanceof DomainError &&
            error.statusCode === 409 &&
            error.message.includes('A blocked-shop.demo-workspace.test')
    );

    assert.equal(store.cloudflare.records.length, beforeRecords);
    assert.equal(store.brandDomains.length, beforeDomains);
    assert.equal(service.getBrandDomains(null, 'blocked-shop').domains.length, 0);
});

test('allocation rejects a workspace domain that is still pending import', async () => {
    const { service, owner } = setup();
    await assert.rejects(
        () =>
            service.allocateWorkspaceSubdomain(
                owner,
                'demo-shop',
                'pending-workspace.test'
            ),
        (error: unknown) =>
            error instanceof DomainError &&
            error.statusCode === 409 &&
            error.message.includes('not ready')
    );
});

test('allocation rejects an already allocated brand subdomain', async () => {
    const { service, owner } = setup();
    await assert.rejects(
        () =>
            service.allocateWorkspaceSubdomain(
                owner,
                'existing-shop',
                'demo-workspace.test'
            ),
        (error: unknown) =>
            error instanceof DomainError && error.statusCode === 409
    );
});

test('visitor cannot allocate a subdomain', async () => {
    const { service } = setup();
    await assert.rejects(
        () =>
            service.allocateWorkspaceSubdomain(
                null,
                'demo-shop',
                'demo-workspace.test'
            ),
        (error: unknown) =>
            error instanceof DomainError && error.statusCode === 401
    );
});

test('allocation falls back to pending ownership while Cloudflare is unavailable and verifies after restore', async () => {
    const { service, owner, admin } = setup();

    assert.throws(
        () => service.setCloudflareAvailable(owner, false),
        (error: unknown) =>
            error instanceof DomainError && error.statusCode === 403
    );
    service.setCloudflareAvailable(admin, false);

    const pending = await service.allocateWorkspaceSubdomain(
        owner,
        'demo-shop',
        'demo-workspace.test'
    );
    assert.equal(pending.status, 'pending_ownership');
    assert.ok(pending.verificationToken);
    assert.match(pending.verificationWarning ?? '', /Cloudflare is unavailable/);

    const pendingView = service.getBrandDomains(owner, 'demo-shop').domains[0];
    assert.equal(pendingView?.status, 'pending_ownership');
    assert.equal(pendingView?.pagesStatus, 'pending');

    await assert.rejects(
        () =>
            service.verifyWorkspaceSubdomain(
                owner,
                'demo-shop',
                'demo-shop.demo-workspace.test'
            ),
        (error: unknown) =>
            error instanceof DomainError && error.statusCode === 503
    );

    service.setCloudflareAvailable(admin, true);
    const verified = await service.verifyWorkspaceSubdomain(
        owner,
        'demo-shop',
        'demo-shop.demo-workspace.test'
    );
    assert.equal(verified.status, 'active');
    assert.equal(verified.verificationMethod, 'managed_zone');
    assert.ok(verified.verifiedAt);

    const activeView = service.getBrandDomains(owner, 'demo-shop').domains[0];
    assert.equal(activeView?.status, 'active');
    assert.equal(activeView?.pagesStatus, 'active');

    const repeated = await service.verifyWorkspaceSubdomain(
        owner,
        'demo-shop',
        'demo-shop.demo-workspace.test'
    );
    assert.equal(repeated.status, 'active');
    assert.equal(repeated.verifiedAt, verified.verifiedAt);

    const auditActions = service.getAudit(admin).map(event => event.action);
    assert.ok(auditActions.includes('domain.allocation_pending'));
    assert.ok(auditActions.includes('domain.verified'));
});

test('admin can reset the demo and Cloudflare state is restored', async () => {
    const { store, service, owner, admin } = setup();
    await service.allocateWorkspaceSubdomain(
        owner,
        'demo-shop',
        'demo-workspace.test'
    );
    service.setCloudflareAvailable(admin, false);

    assert.throws(
        () => service.resetDemo(owner),
        (error: unknown) =>
            error instanceof DomainError && error.statusCode === 403
    );

    const state = service.resetDemo(admin);
    assert.equal(state.cloudflareAvailable, true);
    assert.equal(
        store.cloudflare.records.some(record =>
            record.name.includes('demo-shop.demo-workspace.test')
        ),
        false
    );
    assert.equal(service.getBrandDomains(admin, 'demo-shop').domains.length, 0);
    assert.equal(service.getAudit(admin)[0]?.action, 'demo.reset');
});

test('domain helpers reject malformed names and detect apex domains', async () => {
    const { service, owner } = setup();
    await assert.rejects(
        () =>
            service.allocateWorkspaceSubdomain(
                owner,
                'demo-shop',
                'not a domain'
            ),
        (error: unknown) =>
            error instanceof DomainError && error.statusCode === 400
    );
    assert.equal(isApexDomain('demo-workspace.test'), true);
    assert.equal(isApexDomain('demo-shop.demo-workspace.test'), false);
});
