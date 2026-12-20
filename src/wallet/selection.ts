import { FieldNode, GraphQLResolveInfo, Kind, SelectionSetNode } from 'graphql';

export interface UserSelection {
  accounts: boolean;
  accountTransactions: boolean;
  monthlyStats: boolean;
}

function collectFields(
  selectionSet: SelectionSetNode,
  fragments: GraphQLResolveInfo['fragments'],
  visitedFragments: Set<string>,
): FieldNode[] {
  const fields: FieldNode[] = [];

  for (const selection of selectionSet.selections) {
    if (selection.kind === Kind.FIELD) {
      fields.push(selection);
    } else if (selection.kind === Kind.INLINE_FRAGMENT) {
      fields.push(
        ...collectFields(selection.selectionSet, fragments, visitedFragments),
      );
    } else if (selection.kind === Kind.FRAGMENT_SPREAD) {
      const fragmentName = selection.name.value;
      if (visitedFragments.has(fragmentName)) {
        continue;
      }
      visitedFragments.add(fragmentName);
      const fragment = fragments[fragmentName];
      if (fragment) {
        fields.push(
          ...collectFields(fragment.selectionSet, fragments, visitedFragments),
        );
      }
    }
  }

  return fields;
}

/**
 * Determines which relation groups a `user` query actually asks for, so the
 * service can skip transaction and statistics queries that no client needs.
 */
export function getUserSelection(info: GraphQLResolveInfo): UserSelection {
  const selection: UserSelection = {
    accounts: false,
    accountTransactions: false,
    monthlyStats: false,
  };
  const fragments = info.fragments;

  for (const fieldNode of info.fieldNodes) {
    if (!fieldNode.selectionSet) {
      continue;
    }
    const fields = collectFields(fieldNode.selectionSet, fragments, new Set());
    for (const field of fields) {
      if (field.name.value === 'accounts') {
        selection.accounts = true;
        if (field.selectionSet) {
          const accountFields = collectFields(
            field.selectionSet,
            fragments,
            new Set(),
          );
          selection.accountTransactions = accountFields.some(
            (accountField) => accountField.name.value === 'transactions',
          );
        }
      } else if (field.name.value === 'monthlyStats') {
        selection.monthlyStats = true;
      }
    }
  }

  return selection;
}
