import { ServiceTypeGroups, type HandlerContext, type Platform, type Row, type ServiceInfo, type ServiceTypeDef } from '@openfactory/core';
import { catalogEntry, configTableHandler, readConfigTable, type ConfigTableSpec } from '@openfactory/system';
import { EmailService, type TransportFactory } from './service.ts';
import {
  localTransport, mailgunTransport, mandrillTransport, smtpTransport, sesTransport, sparkpostTransport,
} from './transports.ts';

export * from './utils.ts';
export * from './service.ts';
export * from './transports.ts';

interface EmailTypeDef { spec: ConfigTableSpec; transport: TransportFactory }

const cloud: ConfigTableSpec = { table: 'cloud_email_config', fields: ['domain', 'key'], encrypted: ['key'], emailParams: true, keepEmpty: true };

/** Tipos de email de df-email y df-aws (aws_ses). */
const TYPES: Record<string, EmailTypeDef> = {
  local_email: {
    spec: { fields: [], emailParams: true },
    transport: (cfg) => localTransport(cfg.command),
  },
  smtp_email: {
    spec: {
      table: 'smtp_config', fields: ['host', 'port', 'encryption', 'username', 'password'],
      encrypted: ['username', 'password'], casts: { port: 'integer' }, emailParams: true, keepEmpty: true,
    },
    transport: (cfg) => smtpTransport(cfg.host, cfg.port, cfg.encryption, cfg.username, cfg.password),
  },
  mailgun_email: { spec: cloud, transport: (cfg) => mailgunTransport(cfg.domain, cfg.key) },
  mandrill_email: { spec: cloud, transport: (cfg) => mandrillTransport(cfg.key) },
  sparkpost_email: { spec: cloud, transport: (cfg) => sparkpostTransport(cfg.key) },
  aws_ses: {
    spec: { table: 'aws_config', fields: ['key', 'secret', 'region'], encrypted: ['key', 'secret'], masked: ['secret'] },
    transport: (cfg) => sesTransport(cfg),
  },
};

export const EMAIL_TYPES = Object.keys(TYPES);

function emailServiceType(name: string): ServiceTypeDef {
  const def = TYPES[name];
  const e = catalogEntry(name);
  const readConfig = async (info: ServiceInfo, ctx: HandlerContext): Promise<Row> => {
    const cfg = await readConfigTable(def.spec, info.id, ctx, false);
    for (const k of Object.keys(cfg)) if (typeof cfg[k] === 'string') cfg[k] = ctx.session.replaceLookups(cfg[k] as string, true);
    return cfg;
  };
  return {
    name, label: e?.label ?? name, description: e?.description ?? '', group: e?.group ?? ServiceTypeGroups.EMAIL,
    singleton: false, dependenciesRequired: e?.dependencies_required ?? null, subscriptionRequired: e?.subscription_required ?? null,
    serviceDefinitionEditable: e?.service_definition_editable ?? false,
    config: configTableHandler(name, def.spec),
    factory: (info: ServiceInfo) => new EmailService(info, readConfig, def.transport),
  };
}

/** Registra los tipos de servicio de email. Llamar después de registerSystem. */
export function registerEmail(platform: Platform): void {
  for (const t of EMAIL_TYPES) platform.services.addType(emailServiceType(t));
}
