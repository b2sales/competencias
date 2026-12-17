import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  BatchGetCommand,
  type BatchGetCommandOutput,
  BatchWriteCommand,
  DeleteCommand,
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';

/**
 * Acceso a la tabla single-table `CompetenciasNatacion`.
 * Claves: PK/SK. Índice GSI1: GSI1PK/GSI1SK.
 */

export type Item = Record<string, any> & {
  PK: string;
  SK: string;
  GSI1PK?: string;
  GSI1SK?: string;
};

const client = DynamoDBDocumentClient.from(new DynamoDBClient({}), {
  marshallOptions: { removeUndefinedValues: true },
});

function tableName(): string {
  const name = process.env.TABLE_NAME;
  if (!name) throw new Error('TABLE_NAME no configurado');
  return name;
}

export async function getItem<T extends Item = Item>(PK: string, SK: string): Promise<T | null> {
  const result = await client.send(
    new GetCommand({ TableName: tableName(), Key: { PK, SK }, ConsistentRead: true }),
  );
  return (result.Item as T | undefined) ?? null;
}

/** Inserta o reemplaza un ítem. Con `ifNotExists` falla si ya existe (ConditionalCheckFailed). */
export async function putItem(item: Item, options: { ifNotExists?: boolean } = {}): Promise<void> {
  await client.send(
    new PutCommand({
      TableName: tableName(),
      Item: item,
      ConditionExpression: options.ifNotExists ? 'attribute_not_exists(PK)' : undefined,
    }),
  );
}

/**
 * Inserta o reemplaza un ítem solo si se cumple la condición (ConditionExpression de DynamoDB).
 * Devuelve `false` si la condición falla; cualquier otro error se propaga.
 */
export async function putItemIf(
  item: Item,
  condition: string,
  values: Record<string, unknown> = {},
  names?: Record<string, string>,
): Promise<boolean> {
  try {
    await client.send(
      new PutCommand({
        TableName: tableName(),
        Item: item,
        ConditionExpression: condition,
        ExpressionAttributeValues: Object.keys(values).length > 0 ? values : undefined,
        ExpressionAttributeNames: names,
      }),
    );
    return true;
  } catch (error) {
    if (isConditionalCheckFailed(error)) return false;
    throw error;
  }
}

/**
 * Suma 1 a un contador y devuelve el valor nuevo. Si el ítem es nuevo le pone `ttl` (epoch en segundos),
 * así los contadores de límites de uso se borran solos.
 */
export async function incrementCounter(PK: string, SK: string, ttl: number): Promise<number> {
  const result = await client.send(
    new UpdateCommand({
      TableName: tableName(),
      Key: { PK, SK },
      UpdateExpression: 'ADD #c :one SET #ttl = if_not_exists(#ttl, :ttl)',
      ExpressionAttributeNames: { '#c': 'count', '#ttl': 'ttl' },
      ExpressionAttributeValues: { ':one': 1, ':ttl': ttl },
      ReturnValues: 'UPDATED_NEW',
    }),
  );
  return (result.Attributes?.count as number | undefined) ?? 1;
}

/** Suma `by` a un campo numérico de forma atómica (lo crea en 0 si no existe). */
export async function incrementField(PK: string, SK: string, field: string, by = 1): Promise<void> {
  await client.send(
    new UpdateCommand({
      TableName: tableName(),
      Key: { PK, SK },
      UpdateExpression: 'ADD #f :by',
      ExpressionAttributeNames: { '#f': field },
      ExpressionAttributeValues: { ':by': by },
    }),
  );
}

/** Actualiza campos puntuales de un ítem existente. */
export async function updateFields(
  PK: string,
  SK: string,
  fields: Record<string, unknown>,
): Promise<void> {
  const names: Record<string, string> = {};
  const values: Record<string, unknown> = {};
  const sets: string[] = [];
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined) continue;
    names[`#${key}`] = key;
    values[`:${key}`] = value;
    sets.push(`#${key} = :${key}`);
  }
  if (sets.length === 0) return;
  await client.send(
    new UpdateCommand({
      TableName: tableName(),
      Key: { PK, SK },
      UpdateExpression: `SET ${sets.join(', ')}`,
      ExpressionAttributeNames: names,
      ExpressionAttributeValues: values,
    }),
  );
}

/**
 * Actualiza campos de un ítem solo si se cumple la condición. Devuelve `false` si la condición falla
 * (por ejemplo, la serie ya cambió de estado); cualquier otro error se propaga.
 */
export async function updateFieldsIf(
  PK: string,
  SK: string,
  fields: Record<string, unknown>,
  condition: string,
  conditionValues: Record<string, unknown> = {},
  conditionNames: Record<string, string> = {},
): Promise<boolean> {
  const names: Record<string, string> = { ...conditionNames };
  const values: Record<string, unknown> = { ...conditionValues };
  const sets: string[] = [];
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined) continue;
    names[`#f_${key}`] = key;
    values[`:f_${key}`] = value;
    sets.push(`#f_${key} = :f_${key}`);
  }
  if (sets.length === 0) return true;
  try {
    await client.send(
      new UpdateCommand({
        TableName: tableName(),
        Key: { PK, SK },
        UpdateExpression: `SET ${sets.join(', ')}`,
        ConditionExpression: condition,
        ExpressionAttributeNames: names,
        ExpressionAttributeValues: Object.keys(values).length > 0 ? values : undefined,
      }),
    );
    return true;
  } catch (error) {
    if (isConditionalCheckFailed(error)) return false;
    throw error;
  }
}

/** Borra un ítem y devuelve lo que tenía (null si no existía). Sirve para consumir tickets de un solo uso. */
export async function takeItem<T extends Item = Item>(PK: string, SK: string): Promise<T | null> {
  const result = await client.send(
    new DeleteCommand({ TableName: tableName(), Key: { PK, SK }, ReturnValues: 'ALL_OLD' }),
  );
  return (result.Attributes as T | undefined) ?? null;
}

export async function deleteItem(PK: string, SK: string): Promise<void> {
  await client.send(new DeleteCommand({ TableName: tableName(), Key: { PK, SK } }));
}

async function queryAll(input: Record<string, unknown>): Promise<Item[]> {
  const items: Item[] = [];
  let startKey: Record<string, unknown> | undefined;
  do {
    const result = await client.send(
      new QueryCommand({
        TableName: tableName(),
        ExclusiveStartKey: startKey,
        ...input,
      } as any),
    );
    items.push(...((result.Items as Item[] | undefined) ?? []));
    startKey = result.LastEvaluatedKey as Record<string, unknown> | undefined;
  } while (startKey);
  return items;
}

/** Todos los ítems de una partición, opcionalmente filtrados por prefijo de SK. */
export function queryPartition(PK: string, skPrefix?: string): Promise<Item[]> {
  return queryAll({
    KeyConditionExpression: skPrefix ? 'PK = :pk AND begins_with(SK, :sk)' : 'PK = :pk',
    ExpressionAttributeValues: skPrefix ? { ':pk': PK, ':sk': skPrefix } : { ':pk': PK },
  });
}

/** Consulta el índice GSI1 por partición y prefijo de SK. */
export function queryGsi1(GSI1PK: string, skPrefix?: string, scanForward = true): Promise<Item[]> {
  return queryAll({
    IndexName: 'GSI1',
    KeyConditionExpression: skPrefix ? 'GSI1PK = :pk AND begins_with(GSI1SK, :sk)' : 'GSI1PK = :pk',
    ExpressionAttributeValues: skPrefix ? { ':pk': GSI1PK, ':sk': skPrefix } : { ':pk': GSI1PK },
    ScanIndexForward: scanForward,
  });
}

/** Lee varios ítems por clave (lotes de 100, reintentando los que DynamoDB no procesó). Los que no existen no vienen. */
export async function batchGetItems(requested: { PK: string; SK: string }[]): Promise<Item[]> {
  const found: Item[] = [];
  for (let i = 0; i < requested.length; i += 100) {
    let pending: Record<string, any>[] | undefined = requested.slice(i, i + 100);
    for (let attempt = 0; attempt < 5 && pending && pending.length > 0; attempt++) {
      const result: BatchGetCommandOutput = await client.send(
        new BatchGetCommand({ RequestItems: { [tableName()]: { Keys: pending as any, ConsistentRead: true } } }),
      );
      found.push(...((result.Responses?.[tableName()] as Item[] | undefined) ?? []));
      pending = result.UnprocessedKeys?.[tableName()]?.Keys as Record<string, any>[] | undefined;
    }
  }
  return found;
}

/** Borra ítems en lotes de 25 (límite de BatchWrite). */
export async function deleteKeys(keys: { PK: string; SK: string }[]): Promise<void> {
  for (let i = 0; i < keys.length; i += 25) {
    let pending: Record<string, any>[] = keys.slice(i, i + 25).map((key) => ({
      DeleteRequest: { Key: key },
    }));
    for (let attempt = 0; attempt < 5 && pending.length > 0; attempt++) {
      const result = await client.send(
        new BatchWriteCommand({ RequestItems: { [tableName()]: pending as any } }),
      );
      pending = (result.UnprocessedItems?.[tableName()] as Record<string, any>[] | undefined) ?? [];
    }
  }
}

export function isConditionalCheckFailed(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { name?: string }).name === 'ConditionalCheckFailedException'
  );
}
