export type Role = 'member' | 'workspace_admin';

export type DemoUser = {
    id: string;
    email: string;
    password: string;
    name: string;
    role: Role;
    tenantId: string;
};

export type Actor = {
    id: string;
    email: string;
    name: string;
    role: Role;
    tenantId: string;
};

export type WorkspaceDomainStatus = 'pending' | 'active';
export type VerificationStatus = 'pending' | 'verified';
export type InventoryStatus = 'pending' | 'captured';
export type ImportStatus = 'pending' | 'imported';

export type WorkspaceDomain = {
    zone: string;
    tenantId: string;
    status: WorkspaceDomainStatus;
    isDefault: boolean;
    verificationStatus: VerificationStatus;
    verificationToken: string;
    verificationMethod: string | null;
    verifiedAt: string | null;
    inventoryStatus: InventoryStatus;
    importStatus: ImportStatus;
    createdAt: string;
};

export type Brand = {
    slug: string;
    brand: string;
    tenantId: string;
    ownerUserId: string;
    ownerName: string;
    isExample: boolean;
    domains: string[];
};

export type BrandDomainStatus = 'pending_ownership' | 'verified' | 'active';

export type BrandDomain = {
    domain: string;
    brandSlug: string;
    status: BrandDomainStatus;
    verificationToken: string;
    verificationMethod: string | null;
    verifiedAt: string | null;
    zone: string | null;
    domainSource: 'workspace_subdomain';
    dnsMode: 'managed';
};

export type BrandDomainView = BrandDomain & {
    isApex: boolean;
    verificationName: string;
    pagesStatus: 'pending' | 'active';
};

export type WorkspaceDomainAllocation = {
    domain: string;
    brandSlug: string;
    brand: string;
    status: BrandDomainStatus;
    verificationMethod: string | null;
    verifiedAt: string | null;
};

export type WorkspaceDomainView = WorkspaceDomain & {
    verified: boolean;
    usable: boolean;
    allocations: WorkspaceDomainAllocation[];
};

export type WorkspaceDomainOption = {
    domain: string;
    isDefault: boolean;
    status: WorkspaceDomainStatus;
    importStatus: ImportStatus;
    usable: boolean;
};

export type BrandView = {
    slug: string;
    brand: string;
    ownerName: string;
    isExample: boolean;
    domains: string[];
    ownedByYou: boolean;
};

export type BrandDomainsResponse = {
    brand: BrandView;
    domains: BrandDomainView[];
    workspaceDomains: WorkspaceDomainOption[];
};

export type AllocationResult = {
    domain: string;
    verificationToken: string | null;
    status: BrandDomainStatus;
    verificationMethod: string | null;
    verifiedAt: string | null;
    verificationWarning: string | null;
};

export type VerificationResult = {
    domain: string;
    status: BrandDomainStatus;
    verificationMethod: string | null;
    verifiedAt: string | null;
    verificationWarning: string | null;
};

export type AuditEvent = {
    id: string;
    at: string;
    actor: string;
    action: string;
    target: string;
    detail: Record<string, unknown>;
};

export type DemoState = {
    cloudflareAvailable: boolean;
    tenantName: string;
};
