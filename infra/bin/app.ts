#!/usr/bin/env node
import * as cdk from 'aws-cdk-lib';
import { CompetenciasStack } from '../lib/competencias-stack';

const app = new cdk.App();

const domainName = app.node.tryGetContext('domainName') as string | undefined;
const hostedZoneId = app.node.tryGetContext('hostedZoneId') as string | undefined;
const hostedZoneName = app.node.tryGetContext('hostedZoneName') as string | undefined;

new CompetenciasStack(app, 'CompetenciasNatacionStack', {
  description: 'Competencias de natación - inscripciones, equipos, cronometraje y estadísticas (serverless)',
  domainName,
  hostedZoneId,
  hostedZoneName,
  sesFromEmail: app.node.tryGetContext('sesFromEmail') as string | undefined,
  sesVerifiedDomain: app.node.tryGetContext('sesVerifiedDomain') as string | undefined,
  googleClientId: app.node.tryGetContext('googleClientId') as string | undefined,
  googleClientSecretName: app.node.tryGetContext('googleClientSecretName') as string | undefined,
  cognitoDomainPrefix: app.node.tryGetContext('cognitoDomainPrefix') as string | undefined,
  env: {
    account: process.env.CDK_DEFAULT_ACCOUNT,
    region: process.env.CDK_DEFAULT_REGION ?? process.env.AWS_REGION ?? 'us-east-1',
  },
  tags: {
    app: 'competencias-natacion',
    owner: 'piletas-pacifico',
  },
});

app.synth();
