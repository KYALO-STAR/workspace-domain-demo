import assert from 'node:assert/strict';
import test from 'node:test';
import type { LightMyRequestResponse } from 'fastify';
import { buildApp } from './app.js';

const ALLOWED_ORIGIN = 'http://127.0.0.1:5173';

function responseCookie(response: LightMyRequestResponse): string {
    const raw = response.headers['set-cookie'];
    const first = Array.isArray(raw) ? raw[0] : raw;
    if (typeof first !== 'string') throw new Error('Expected a session cookie');
    return first.split(';')[0] ?? '';
}

async function login(
    app: Awaited<ReturnType<typeof buildApp>>,
    email: string,
    password: string
): Promise<string> {
    const response = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        headers: { origin: ALLOWED_ORIGIN },
        payload: { email, password },
    });
    assert.equal(response.statusCode, 200);
    return responseCookie(response);
}

test('visitor can read demo data but cannot mutate', async t => {
    const app = await buildApp({ allowedOrigins: [ALLOWED_ORIGIN] });
    t.after(() => app.close());

    const brands = await app.inject({ method: 'GET', url: '/api/brands' });
    assert.equal(brands.statusCode, 200);
    assert.equal(brands.json().brands.length, 3);

    const domains = await app.inject({
        method: 'GET',
        url: '/api/brands/demo-shop/domains',
    });
    assert.equal(domains.statusCode, 200);
    assert.equal(domains.json().workspaceDomains[0].usable, true);

    const audit = await app.inject({ method: 'GET', url: '/api/audit' });
    assert.equal(audit.statusCode, 401);

    const allocate = await app.inject({
        method: 'POST',
        url: '/api/brands/demo-shop/domains/workspace',
        payload: { workspaceDomain: 'demo-workspace.test' },
    });
    assert.equal(allocate.statusCode, 401);
});

test('owner session allocates a subdomain, conflicts are 409, and logout clears the session', async t => {
    const app = await buildApp({ allowedOrigins: [ALLOWED_ORIGIN] });
    t.after(() => app.close());

    const cookie = await login(app, 'owner@demo.test', 'demo-owner');
    const me = await app.inject({
        method: 'GET',
        url: '/api/auth/me',
        headers: { cookie },
    });
    assert.equal(me.json().user.email, 'owner@demo.test');

    const allocate = await app.inject({
        method: 'POST',
        url: '/api/brands/demo-shop/domains/workspace',
        headers: { cookie, origin: ALLOWED_ORIGIN },
        payload: { workspaceDomain: 'demo-workspace.test' },
    });
    assert.equal(allocate.statusCode, 200);
    assert.equal(allocate.json().domain, 'demo-shop.demo-workspace.test');
    assert.equal(allocate.json().status, 'active');

    const conflict = await app.inject({
        method: 'POST',
        url: '/api/brands/blocked-shop/domains/workspace',
        headers: { cookie, origin: ALLOWED_ORIGIN },
        payload: { workspaceDomain: 'demo-workspace.test' },
    });
    assert.equal(conflict.statusCode, 409);
    assert.match(conflict.json().error, /already has DNS records/);

    const audit = await app.inject({
        method: 'GET',
        url: '/api/audit',
        headers: { cookie },
    });
    assert.equal(audit.json().events[0].action, 'domain.allocated');

    const logout = await app.inject({
        method: 'POST',
        url: '/api/auth/logout',
        headers: { cookie, origin: ALLOWED_ORIGIN },
    });
    assert.equal(logout.statusCode, 200);

    const afterLogout = await app.inject({
        method: 'GET',
        url: '/api/auth/me',
        headers: { cookie },
    });
    assert.equal(afterLogout.json().user, null);
});

test('pending fallback can be verified after the admin restores Cloudflare', async t => {
    const app = await buildApp({ allowedOrigins: [ALLOWED_ORIGIN] });
    t.after(() => app.close());

    const ownerCookie = await login(app, 'owner@demo.test', 'demo-owner');
    const adminCookie = await login(app, 'admin@demo.test', 'demo-admin');

    const ownerToggle = await app.inject({
        method: 'PATCH',
        url: '/api/demo/cloudflare',
        headers: { cookie: ownerCookie, origin: ALLOWED_ORIGIN },
        payload: { available: false },
    });
    assert.equal(ownerToggle.statusCode, 403);

    const disable = await app.inject({
        method: 'PATCH',
        url: '/api/demo/cloudflare',
        headers: { cookie: adminCookie, origin: ALLOWED_ORIGIN },
        payload: { available: false },
    });
    assert.equal(disable.statusCode, 200);
    assert.equal(disable.json().cloudflareAvailable, false);

    const allocate = await app.inject({
        method: 'POST',
        url: '/api/brands/demo-shop/domains/workspace',
        headers: { cookie: ownerCookie, origin: ALLOWED_ORIGIN },
        payload: { workspaceDomain: 'demo-workspace.test' },
    });
    assert.equal(allocate.statusCode, 200);
    assert.equal(allocate.json().status, 'pending_ownership');
    assert.ok(allocate.json().verificationWarning);

    const blockedVerify = await app.inject({
        method: 'POST',
        url: '/api/brands/demo-shop/domains/demo-shop.demo-workspace.test/verify',
        headers: { cookie: ownerCookie, origin: ALLOWED_ORIGIN },
    });
    assert.equal(blockedVerify.statusCode, 503);

    const enable = await app.inject({
        method: 'PATCH',
        url: '/api/demo/cloudflare',
        headers: { cookie: adminCookie, origin: ALLOWED_ORIGIN },
        payload: { available: true },
    });
    assert.equal(enable.statusCode, 200);

    const verify = await app.inject({
        method: 'POST',
        url: '/api/brands/demo-shop/domains/demo-shop.demo-workspace.test/verify',
        headers: { cookie: ownerCookie, origin: ALLOWED_ORIGIN },
    });
    assert.equal(verify.statusCode, 200);
    assert.equal(verify.json().status, 'active');
});

test('mutations reject untrusted origins and admin reset requires the admin role', async t => {
    const app = await buildApp({ allowedOrigins: [ALLOWED_ORIGIN] });
    t.after(() => app.close());

    const evilLogin = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        headers: { origin: 'http://evil.test' },
        payload: { email: 'owner@demo.test', password: 'demo-owner' },
    });
    assert.equal(evilLogin.statusCode, 403);

    const ownerCookie = await login(app, 'owner@demo.test', 'demo-owner');
    const adminCookie = await login(app, 'admin@demo.test', 'demo-admin');

    const evilMutation = await app.inject({
        method: 'POST',
        url: '/api/demo/reset',
        headers: { cookie: adminCookie, origin: 'http://evil.test' },
    });
    assert.equal(evilMutation.statusCode, 403);

    const ownerReset = await app.inject({
        method: 'POST',
        url: '/api/demo/reset',
        headers: { cookie: ownerCookie, origin: ALLOWED_ORIGIN },
    });
    assert.equal(ownerReset.statusCode, 403);

    const reset = await app.inject({
        method: 'POST',
        url: '/api/demo/reset',
        headers: { cookie: adminCookie, origin: ALLOWED_ORIGIN },
    });
    assert.equal(reset.statusCode, 200);
    assert.equal(reset.json().cloudflareAvailable, true);
});
