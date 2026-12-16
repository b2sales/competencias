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
