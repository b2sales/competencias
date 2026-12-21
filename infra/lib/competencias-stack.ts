import * as fs from 'node:fs';
import * as path from 'node:path';
import * as cdk from 'aws-cdk-lib';
import { Construct } from 'constructs';
import * as apigw from 'aws-cdk-lib/aws-apigatewayv2';
import * as apigwIntegrations from 'aws-cdk-lib/aws-apigatewayv2-integrations';
import * as apigwAuthorizers from 'aws-cdk-lib/aws-apigatewayv2-authorizers';
import * as acm from 'aws-cdk-lib/aws-certificatemanager';
import * as cloudfront from 'aws-cdk-lib/aws-cloudfront';
import * as origins from 'aws-cdk-lib/aws-cloudfront-origins';
import * as cognito from 'aws-cdk-lib/aws-cognito';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import { NodejsFunction } from 'aws-cdk-lib/aws-lambda-nodejs';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as route53 from 'aws-cdk-lib/aws-route53';
import * as route53Targets from 'aws-cdk-lib/aws-route53-targets';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as s3deploy from 'aws-cdk-lib/aws-s3-deployment';
import * as secretsmanager from 'aws-cdk-lib/aws-secretsmanager';

export interface CompetenciasStackProps extends cdk.StackProps {
  /** Dominio personalizado opcional para CloudFront (ej. competencias.b2sales.io). */
  domainName?: string;
  /** ID de la Hosted Zone en Route 53 (requerido si se indica domainName). */
  hostedZoneId?: string;
  /** Nombre de la Hosted Zone en Route 53 (ej. b2sales.io). */
  hostedZoneName?: string;
  /** Remitente de los mails de Cognito (debe pertenecer a un dominio verificado en SES). */
  sesFromEmail?: string;
  sesVerifiedDomain?: string;
  /** Login con Google: client id, nombre del secreto en Secrets Manager con el client secret y prefijo del dominio de Cognito. */
  googleClientId?: string;
  googleClientSecretName?: string;
  cognitoDomainPrefix?: string;
}

/**
 * Stack único y serverless:
 * CloudFront -> S3 (SPA) y /api/* -> API Gateway HTTP API -> Lambda -> DynamoDB.
 * Todo en modo pay-per-use para minimizar el costo mensual.
 */
export class CompetenciasStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props: CompetenciasStackProps) {
    super(scope, id, props);

    const root = path.resolve(__dirname, '..', '..');
    const frontendDist = path.join(root, 'frontend', 'dist');
    const backendEntry = path.join(root, 'backend', 'src', 'index.ts');

    if (!fs.existsSync(path.join(frontendDist, 'index.html'))) {
      throw new Error('Falta el build del frontend. Ejecutá `npm run build -w frontend` antes de synth/deploy.');
    }

    /* ----------------------------- DynamoDB ----------------------------- */

    const table = new dynamodb.Table(this, 'CompetenciasTable', {
      tableName: 'CompetenciasNatacion',
      partitionKey: { name: 'PK', type: dynamodb.AttributeType.STRING },
      sortKey: { name: 'SK', type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      timeToLiveAttribute: 'ttl',
      pointInTimeRecoverySpecification: { pointInTimeRecoveryEnabled: true },
      deletionProtection: true,
      removalPolicy: cdk.RemovalPolicy.RETAIN,
    });
    table.addGlobalSecondaryIndex({
      indexName: 'GSI1',
      partitionKey: { name: 'GSI1PK', type: dynamodb.AttributeType.STRING },
      sortKey: { name: 'GSI1SK', type: dynamodb.AttributeType.STRING },
      projectionType: dynamodb.ProjectionType.ALL,
    });

    /* ------------------------------ Cognito ----------------------------- */

    // Un solo pool para dos tipos de cuenta:
    // - Organizadores: las crea el administrador y pertenecen al grupo `organizadores` (la API lo exige).
    // - Competidores: se registran solos (mail + contraseña o Google) y se vinculan a su DNI.
    const userPool = new cognito.UserPool(this, 'OrganizersUserPool', {
      userPoolName: 'competencias-natacion-organizadores',
      selfSignUpEnabled: true,
      signInAliases: { email: true },
      autoVerify: { email: true },
      accountRecovery: cognito.AccountRecovery.EMAIL_ONLY,
      // Códigos de verificación y recuperación de clave por SES (dominio verificado en la cuenta).
      ...(props.sesFromEmail && props.sesVerifiedDomain
        ? {
            email: cognito.UserPoolEmail.withSES({
              fromEmail: props.sesFromEmail,
              fromName: 'Piletas Pacífico',
              sesVerifiedDomain: props.sesVerifiedDomain,
              sesRegion: this.region,
            }),
          }
        : {}),
      userVerification: {
        emailSubject: 'Tu código de verificación · Piletas Pacífico',
        emailBody: 'Tu código de verificación es {####}',
        emailStyle: cognito.VerificationEmailStyle.CODE,
      },
      passwordPolicy: {
        minLength: 10,
        requireLowercase: true,
        requireUppercase: false,
        requireDigits: true,
        requireSymbols: false,
      },
      removalPolicy: cdk.RemovalPolicy.RETAIN,
    });

    // Grupo de los organizadores: las rutas del panel de administración lo exigen en el token.
    new cognito.CfnUserPoolGroup(this, 'OrganizersGroup', {
      userPoolId: userPool.userPoolId,
      groupName: 'organizadores',
      description: 'Organizadores de competencias (acceso al panel de administración)',
    });

    // Login con Google (Hosted UI de Cognito). El secreto vive en Secrets Manager, nunca en el repo.
    const googleEnabled = Boolean(props.googleClientId && props.googleClientSecretName && props.cognitoDomainPrefix);
    const googleProvider = googleEnabled
      ? new cognito.UserPoolIdentityProviderGoogle(this, 'GoogleProvider', {
          userPool,
          clientId: props.googleClientId!,
          clientSecretValue: cdk.SecretValue.secretsManager(props.googleClientSecretName!),
          scopes: ['openid', 'email', 'profile'],
          attributeMapping: {
            email: cognito.ProviderAttribute.GOOGLE_EMAIL,
            givenName: cognito.ProviderAttribute.GOOGLE_GIVEN_NAME,
            familyName: cognito.ProviderAttribute.GOOGLE_FAMILY_NAME,
          },
        })
      : undefined;
    const userPoolDomain = props.cognitoDomainPrefix
      ? userPool.addDomain('HostedUiDomain', { cognitoDomain: { domainPrefix: props.cognitoDomainPrefix } })
      : undefined;
    const cognitoDomainHost = props.cognitoDomainPrefix
      ? `${props.cognitoDomainPrefix}.auth.${this.region}.amazoncognito.com`
      : undefined;
    const competitorUrls = [
      ...(props.domainName ? [`https://${props.domainName}/competidor/ingresar`] : []),
      'http://localhost:5173/competidor/ingresar',
    ];

    const userPoolClient = userPool.addClient('WebClient', {
      generateSecret: false,
      preventUserExistenceErrors: true,
      authFlows: { userSrp: true, userPassword: false },
      ...(googleEnabled
        ? {
            oAuth: {
              flows: { authorizationCodeGrant: true },
              scopes: [cognito.OAuthScope.OPENID, cognito.OAuthScope.EMAIL, cognito.OAuthScope.PROFILE],
              callbackUrls: competitorUrls,
              logoutUrls: competitorUrls,
            },
            supportedIdentityProviders: [
              cognito.UserPoolClientIdentityProvider.COGNITO,
              cognito.UserPoolClientIdentityProvider.GOOGLE,
            ],
          }
        : {}),
      // 12 h: una jornada larga de competencia no depende de una renovación del token en el medio.
      accessTokenValidity: cdk.Duration.hours(12),
      idTokenValidity: cdk.Duration.hours(12),
      refreshTokenValidity: cdk.Duration.days(30),
    });
    // El cliente referencia al proveedor de Google: tiene que existir antes.
    if (googleProvider) userPoolClient.node.addDependency(googleProvider);
    void userPoolDomain;

    /* ------------------------- Secreto de sesión ------------------------ */

    // Clave para firmar el JWT de sesión de los cronometristas (Secrets Manager).
    const sessionSecret = new secretsmanager.Secret(this, 'SessionSecret', {
      description: 'Clave de firma para sesiones de profesores cronometristas',
      generateSecretString: { excludePunctuation: true, passwordLength: 64 },
      removalPolicy: cdk.RemovalPolicy.RETAIN,
    });

    /* --------------------------- Medios de la competencia ---------------- */

    // Fotos y videos: el celular sube directo a S3 con una URL firmada. El bucket no es público.
    const mediaBucket = new s3.Bucket(this, 'MediaBucket', {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      removalPolicy: cdk.RemovalPolicy.RETAIN,
      cors: [
        {
          allowedMethods: [s3.HttpMethods.GET, s3.HttpMethods.PUT, s3.HttpMethods.HEAD],
          allowedOrigins: [
            'http://localhost:5173',
            ...(props.domainName ? [`https://${props.domainName}`] : []),
          ],
          allowedHeaders: ['*'],
          exposedHeaders: ['ETag', 'Content-Type', 'Content-Length'],
          maxAge: 3600,
        },
      ],
    });

    /* ------------------------------ Lambda ------------------------------ */

    const apiLogGroup = new logs.LogGroup(this, 'ApiFunctionLogs', {
      retention: logs.RetentionDays.ONE_MONTH,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    const apiFunction = new NodejsFunction(this, 'ApiFunction', {
      entry: backendEntry,
      handler: 'handler',
      runtime: lambda.Runtime.NODEJS_22_X,
      architecture: lambda.Architecture.ARM_64,
      // sharp necesita más memoria y tiempo para achicar fotos de hasta 20 MB.
      memorySize: 1024,
      timeout: cdk.Duration.seconds(29),
      logGroup: apiLogGroup,
      environment: {
        TABLE_NAME: table.tableName,
        SESSION_SECRET_ARN: sessionSecret.secretArn,
        MEDIA_BUCKET: mediaBucket.bucketName,
        NODE_OPTIONS: '--enable-source-maps',
      },
      bundling: {
        minify: true,
        sourceMap: true,
        target: 'node22',
        // sharp es nativo: se instala para Linux ARM64, no se mete en el bundle.
        // heic-convert carga WASM por ruta de archivo, así que también va como módulo.
        nodeModules: ['sharp', 'heic-convert'],
        externalModules: ['sharp', 'heic-convert'],
        // En la Mac, sin Docker, npm instalaría el binario de sharp para macOS y Lambda fallaría.
        forceDockerBundling: true,
      },
      projectRoot: root,
      depsLockFilePath: path.join(root, 'package-lock.json'),
    });

    table.grantReadWriteData(apiFunction);
    sessionSecret.grantRead(apiFunction);
    mediaBucket.grantReadWrite(apiFunction);

    /* ---------------------- WebSocket (avisos en vivo) ------------------- */

    // Los celulares, el panel y el monitor abren una conexión y reciben avisos de cambios
    // (largada de series, carriles, pasadas, quién cronometra) sin tener que consultar seguido.
    const wsLogGroup = new logs.LogGroup(this, 'WsFunctionLogs', {
      retention: logs.RetentionDays.ONE_MONTH,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });
    const wsFunction = new NodejsFunction(this, 'WsFunction', {
      entry: path.join(root, 'backend', 'src', 'wsIndex.ts'),
      handler: 'handler',
      runtime: lambda.Runtime.NODEJS_22_X,
      architecture: lambda.Architecture.ARM_64,
      memorySize: 256,
      timeout: cdk.Duration.seconds(10),
      logGroup: wsLogGroup,
      environment: {
        TABLE_NAME: table.tableName,
        NODE_OPTIONS: '--enable-source-maps',
      },
      bundling: {
        minify: true,
        sourceMap: true,
        target: 'node22',
        externalModules: [],
      },
      projectRoot: root,
      depsLockFilePath: path.join(root, 'package-lock.json'),
    });
    table.grantReadWriteData(wsFunction);

    const wsIntegration = new apigwIntegrations.WebSocketLambdaIntegration('WsIntegration', wsFunction);
    const webSocketApi = new apigw.WebSocketApi(this, 'WebSocketApi', {
      apiName: 'competencias-natacion-ws',
      description: 'Avisos en tiempo real de competencias de natación',
      connectRouteOptions: { integration: wsIntegration },
      disconnectRouteOptions: { integration: wsIntegration },
      defaultRouteOptions: { integration: wsIntegration },
    });
    // El cliente manda {"action":"ping"} cada pocos minutos para que API Gateway no corte por inactividad.
    webSocketApi.addRoute('ping', { integration: wsIntegration });
    const webSocketStage = new apigw.WebSocketStage(this, 'WebSocketStage', {
      webSocketApi,
      stageName: 'prod',
      autoDeploy: true,
      throttle: { rateLimit: 50, burstLimit: 100 },
    });
    webSocketStage.grantManagementApiAccess(wsFunction);
    // La API HTTP publica los avisos a las conexiones abiertas.
    webSocketStage.grantManagementApiAccess(apiFunction);
    apiFunction.addEnvironment('WS_MANAGEMENT_URL', webSocketStage.callbackUrl);

    /* ---------------------------- API Gateway --------------------------- */

    const httpApi = new apigw.HttpApi(this, 'HttpApi', {
      apiName: 'competencias-natacion-api',
      description: 'API de competencias de natación',
      createDefaultStage: false,
    });

    new apigw.HttpStage(this, 'DefaultStage', {
      httpApi,
      stageName: '$default',
      autoDeploy: true,
      throttle: { rateLimit: 20, burstLimit: 40 },
    });

    const integration = new apigwIntegrations.HttpLambdaIntegration('ApiIntegration', apiFunction);
    const organizerAuthorizer = new apigwAuthorizers.HttpUserPoolAuthorizer('OrganizerAuthorizer', userPool, {
      userPoolClients: [userPoolClient],
    });

    // Rutas públicas (QR de inscripción e ingreso de cronometristas con código): sin credenciales.
    httpApi.addRoutes({
      path: '/api/public/{proxy+}',
      methods: [apigw.HttpMethod.ANY],
      integration,
    });
    httpApi.addRoutes({
      path: '/api/teacher-auth/{proxy+}',
      methods: [apigw.HttpMethod.ANY],
      integration,
    });
    // Cronometraje: el JWT de sesión propio se valida dentro de la Lambda.
    httpApi.addRoutes({
      path: '/api/timekeeper/{proxy+}',
      methods: [apigw.HttpMethod.ANY],
      integration,
    });
    // Resto de la API: solo organizadores autenticados con Cognito.
    httpApi.addRoutes({
      path: '/api/{proxy+}',
      methods: [apigw.HttpMethod.ANY],
      integration,
      authorizer: organizerAuthorizer,
    });

    /* ------------------------ S3 + CloudFront --------------------------- */

    const siteBucket = new s3.Bucket(this, 'SiteBucket', {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
      autoDeleteObjects: true,
    });

    const apiDomain = cdk.Fn.select(2, cdk.Fn.split('/', httpApi.apiEndpoint));

    const customDomain =
      props.domainName && props.hostedZoneId && props.hostedZoneName
        ? (() => {
            const zone = route53.HostedZone.fromHostedZoneAttributes(this, 'HostedZone', {
              hostedZoneId: props.hostedZoneId,
              zoneName: props.hostedZoneName,
            });
            const certificate = new acm.Certificate(this, 'SiteCertificate', {
              domainName: props.domainName,
              validation: acm.CertificateValidation.fromDns(zone),
            });
            return { zone, certificate, domainName: props.domainName };
          })()
        : undefined;

    const spaRewrite = new cloudfront.Function(this, 'SpaRewriteFunction', {
      comment: 'Reescribe rutas de la SPA a /index.html sin afectar /api/*',
      code: cloudfront.FunctionCode.fromInline(
        'function handler(event) { var req = event.request; if (!req.uri.includes(".")) { req.uri = "/index.html"; } return req; }',
      ),
    });

    const distribution = new cloudfront.Distribution(this, 'SiteDistribution', {
      comment: 'Competencias de natación',
      defaultRootObject: 'index.html',
      priceClass: cloudfront.PriceClass.PRICE_CLASS_100,
      ...(customDomain
        ? {
            domainNames: [customDomain.domainName],
            certificate: customDomain.certificate,
            minimumProtocolVersion: cloudfront.SecurityPolicyProtocol.TLS_V1_2_2021,
          }
        : {}),
      defaultBehavior: {
        origin: origins.S3BucketOrigin.withOriginAccessControl(siteBucket),
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        cachePolicy: cloudfront.CachePolicy.CACHING_OPTIMIZED,
        functionAssociations: [
          {
            function: spaRewrite,
            eventType: cloudfront.FunctionEventType.VIEWER_REQUEST,
          },
        ],
      },
      additionalBehaviors: {
        '/api/*': {
          origin: new origins.HttpOrigin(apiDomain),
          viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.HTTPS_ONLY,
          allowedMethods: cloudfront.AllowedMethods.ALLOW_ALL,
          cachePolicy: cloudfront.CachePolicy.CACHING_DISABLED,
          originRequestPolicy: cloudfront.OriginRequestPolicy.ALL_VIEWER_EXCEPT_HOST_HEADER,
        },
      },
    });

    // El sitio también se abre por el dominio de CloudFront, además del dominio propio.
    mediaBucket.addCorsRule({
      allowedMethods: [s3.HttpMethods.GET, s3.HttpMethods.PUT, s3.HttpMethods.HEAD],
      allowedOrigins: [`https://${distribution.distributionDomainName}`],
      allowedHeaders: ['*'],
      exposedHeaders: ['ETag', 'Content-Type', 'Content-Length'],
      maxAge: 3600,
    });

    if (customDomain) {
      const target = route53.RecordTarget.fromAlias(new route53Targets.CloudFrontTarget(distribution));
      new route53.ARecord(this, 'SiteAliasRecord', {
        zone: customDomain.zone,
        recordName: customDomain.domainName,
        target,
      });
      new route53.AaaaRecord(this, 'SiteAliasRecordV6', {
        zone: customDomain.zone,
        recordName: customDomain.domainName,
        target,
      });
    }

    // Configuración pública del frontend (IDs de Cognito, región) generada en el deploy.
    new s3deploy.BucketDeployment(this, 'DeploySite', {
      sources: [
        s3deploy.Source.asset(frontendDist),
        s3deploy.Source.jsonData('config.json', {
          region: this.region,
          userPoolId: userPool.userPoolId,
          userPoolClientId: userPoolClient.userPoolClientId,
          apiBaseUrl: '/api',
          wsUrl: webSocketStage.url,
          // Hosted UI de Cognito para "Continuar con Google" (vacío si no está configurado).
          ...(googleEnabled && cognitoDomainHost ? { cognitoDomain: cognitoDomainHost } : {}),
        }),
      ],
      destinationBucket: siteBucket,
      distribution,
      distributionPaths: ['/*'],
      memoryLimit: 512,
    });

    /* ------------------------------ Outputs ----------------------------- */

    new cdk.CfnOutput(this, 'SiteUrl', {
      value: `https://${customDomain ? customDomain.domainName : distribution.distributionDomainName}`,
      description: 'URL del panel y del formulario QR',
    });
    new cdk.CfnOutput(this, 'UserPoolId', { value: userPool.userPoolId });
    new cdk.CfnOutput(this, 'UserPoolClientId', { value: userPoolClient.userPoolClientId });
    new cdk.CfnOutput(this, 'ApiUrl', { value: httpApi.apiEndpoint });
    new cdk.CfnOutput(this, 'WebSocketUrl', { value: webSocketStage.url });
    new cdk.CfnOutput(this, 'TableName', { value: table.tableName });
    new cdk.CfnOutput(this, 'MediaBucketName', { value: mediaBucket.bucketName });
  }
}
