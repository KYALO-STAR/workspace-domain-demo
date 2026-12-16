import { FakeCloudflareState } from './fake-cloudflare.js';
import type {
    Actor,
    AuditEvent,
    Brand,
    BrandDomain,
    DemoUser,
    WorkspaceDomain,
} from './types.js';

export const DEMO_TENANT_ID = 'tenant-demo';
export const DEMO_TENANT_NAME = 'Demo Workspace';

export function seedUsers(): DemoUser[] {
    return [
        {
            id: 'user-owner',
            email: 'owner@demo.test',
            password: 'demo-owner',
            name: 'Demo Brand Owner',
            role: 'member',
            tenantId: DEMO_TENANT_ID,
        },
        {
            id: 'user-admin',
            email: 'admin@demo.test',
            password: 'demo-admin',
            name: 'Demo Workspace Admin',
            role: 'workspace_admin',
            tenantId: DEMO_TENANT_ID,
        },
    ];
}

export function actorFromUser(user: DemoUser | null | undefined): Actor | null {
    if (!user) return null;
    return {
        id: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
        tenantId: user.tenantId,
    };
}

function seedWorkspaceDomains(): WorkspaceDomain[] {
    return [
        {
            zone: 'demo-workspace.test',
            tenantId: DEMO_TENANT_ID,
            status: 'active',
            isDefault: true,
            verificationStatus: 'verified',
            verificationToken: 'workspace-token-demo-workspace',
            verificationMethod: 'managed_zone',
            verifiedAt: '2026-12-16T09:00:00.000Z',
            inventoryStatus: 'captured',
            importStatus: 'imported',
            createdAt: '2026-12-16T08:30:00.000Z',
        },
        {
            zone: 'pending-workspace.test',
            tenantId: DEMO_TENANT_ID,
            status: 'pending',
            isDefault: false,
            verificationStatus: 'pending',
            verificationToken: 'workspace-token-pending-workspace',
            verificationMethod: null,
            verifiedAt: null,
            inventoryStatus: 'captured',
            importStatus: 'pending',
            createdAt: '2026-12-16T08:40:00.000Z',
        },
    ];
}

function seedBrands(): Brand[] {
    return [
        {
            slug: 'demo-shop',
            brand: 'Demo Shop',
            tenantId: DEMO_TENANT_ID,
            ownerUserId: 'user-owner',
            ownerName: 'Demo Brand Owner',
            isExample: false,
            domains: [],
        },
        {
            slug: 'blocked-shop',
            brand: 'Blocked Shop',
            tenantId: DEMO_TENANT_ID,
            ownerUserId: 'user-owner',
            ownerName: 'Demo Brand Owner',
            isExample: false,
            domains: [],
        },
        {
            slug: 'existing-shop',
            brand: 'Existing Shop',
            tenantId: DEMO_TENANT_ID,
            ownerUserId: 'user-owner',
            ownerName: 'Demo Brand Owner',
            isExample: false,
            domains: ['existing-shop.demo-workspace.test'],
        },
    ];
}

function seedBrandDomains(): BrandDomain[] {
    return [
        {
            domain: 'existing-shop.demo-workspace.test',
            brandSlug: 'existing-shop',
            status: 'verified',
            verificationToken: 'seed-token-existing-shop',
            verificationMethod: 'managed_zone',
            verifiedAt: '2026-12-16T09:10:00.000Z',
            zone: 'demo-workspace.test',
            domainSource: 'workspace_subdomain',
            dnsMode: 'managed',
        },
    ];
}

export class DemoStore {
    users: DemoUser[] = [];
    brands: Brand[] = [];
    brandDomains: BrandDomain[] = [];
    workspaceDomains: WorkspaceDomain[] = [];
    audit: AuditEvent[] = [];
    cloudflare = new FakeCloudflareState();

    private auditCounter = 0;
    private locks = new Map<string, Promise<void>>();

    constructor() {
        this.reset();
    }

    reset(): void {
        this.users = seedUsers();
        this.brands = seedBrands();
        this.brandDomains = seedBrandDomains();
        this.workspaceDomains = seedWorkspaceDomains();
        this.audit = [];
        this.auditCounter = 0;
        this.locks.clear();
        this.cloudflare.reset();
    }

    addAudit(input: Omit<AuditEvent, 'id' | 'at'>): AuditEvent {
        this.auditCounter += 1;
        const event: AuditEvent = {
            id: `audit-${this.auditCounter}`,
            at: new Date().toISOString(),
            ...input,
        };
        this.audit.push(event);
        return event;
    }

    async withHostLock<T>(host: string, operation: () => Promise<T>): Promise<T> {
        const previous = this.locks.get(host) ?? Promise.resolve();
        let release!: () => void;
        const gate = new Promise<void>(resolve => {
            release = resolve;
        });
        const current = previous.then(() => gate);
        this.locks.set(host, current);

        await previous;
        try {
            return await operation();
        } finally {
            release();
            if (this.locks.get(host) === current) this.locks.delete(host);
        }
    }
}
