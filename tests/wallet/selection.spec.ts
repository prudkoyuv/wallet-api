import { describe, expect, it } from '@jest/globals';
import { FragmentDefinitionNode, Kind, parse } from 'graphql';
import { getUserSelection } from '../../src/wallet/selection.js';

function selectionInfo(query: string) {
  const document = parse(query);
  const operation = document.definitions.find(
    (definition) => definition.kind === Kind.OPERATION_DEFINITION,
  );
  if (!operation || operation.kind !== Kind.OPERATION_DEFINITION) {
    throw new Error('Operation not found');
  }
  const userField = operation.selectionSet.selections.find(
    (selection) =>
      selection.kind === Kind.FIELD && selection.name.value === 'user',
  );
  if (!userField || userField.kind !== Kind.FIELD) {
    throw new Error('user field not found');
  }
  const fragments: Record<string, FragmentDefinitionNode> = {};
  for (const definition of document.definitions) {
    if (definition.kind === Kind.FRAGMENT_DEFINITION) {
      fragments[definition.name.value] = definition;
    }
  }
  return {
    fieldNodes: [userField],
    fragments,
  } as unknown as Parameters<typeof getUserSelection>[0];
}

describe('getUserSelection', () => {
  it('detects the full README selection', () => {
    const info = selectionInfo(`
      query {
        user(name: "Alice") {
          name
          accounts {
            currency
            balance
            available
            transactions { amount createdAt }
          }
          monthlyStats { month income expense count }
        }
      }
    `);
    expect(getUserSelection(info)).toEqual({
      accounts: true,
      accountTransactions: true,
      monthlyStats: true,
    });
  });

  it('skips transactions when accounts are selected without them', () => {
    const info = selectionInfo(`
      query {
        user(name: "Alice") {
          accounts { currency balance available }
          monthlyStats { month income }
        }
      }
    `);
    expect(getUserSelection(info)).toEqual({
      accounts: true,
      accountTransactions: false,
      monthlyStats: true,
    });
  });

  it('understands aliases, inline fragments and named fragments', () => {
    const info = selectionInfo(`
      fragment Stats on User {
        monthlyStats { month }
      }
      query {
        user(name: "Alice") {
          ...UserFields
          ... on User {
            ...Stats
          }
        }
      }
      fragment UserFields on User {
        wallet: accounts {
          ... on Account {
            transactions { amount }
          }
        }
      }
    `);
    expect(getUserSelection(info)).toEqual({
      accounts: true,
      accountTransactions: true,
      monthlyStats: true,
    });
  });

  it('reports nothing for a name-only query', () => {
    const info = selectionInfo(`query { user(name: "Alice") { name } }`);
    expect(getUserSelection(info)).toEqual({
      accounts: false,
      accountTransactions: false,
      monthlyStats: false,
    });
  });
});
