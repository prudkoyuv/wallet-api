import { Module } from '@nestjs/common';
import { AccountResolver } from './account.resolver.js';
import { UserResolver } from './user.resolver.js';
import { WalletResolver } from './wallet.resolver.js';
import { WalletService } from './wallet.service.js';

@Module({
  providers: [WalletResolver, UserResolver, AccountResolver, WalletService],
  exports: [WalletService],
})
export class WalletModule {}
