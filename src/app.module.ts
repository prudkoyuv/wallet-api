import { ApolloServerPluginLandingPageLocalDefault } from '@apollo/server/plugin/landingPage/default';
import { ApolloDriver, ApolloDriverConfig } from '@nestjs/apollo';
import { Module } from '@nestjs/common';
import { GraphQLModule } from '@nestjs/graphql';
import { AppResolver } from './app.resolver.js';
import { HealthController } from './health/health.controller.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { createWalletLoaders } from './wallet/wallet.loaders.js';
import { WalletModule } from './wallet/wallet.module.js';
import { WalletService } from './wallet/wallet.service.js';

@Module({
  imports: [
    PrismaModule,
    WalletModule,
    GraphQLModule.forRootAsync<ApolloDriverConfig>({
      driver: ApolloDriver,
      imports: [WalletModule],
      inject: [WalletService],
      useFactory: (wallet: WalletService) => ({
        autoSchemaFile: true,
        playground: false,
        introspection: process.env.GRAPHQL_INTROSPECTION === 'true',
        plugins: [ApolloServerPluginLandingPageLocalDefault()],
        context: () => ({ loaders: createWalletLoaders(wallet) }),
      }),
    }),
  ],
  controllers: [HealthController],
  providers: [AppResolver],
})
export class AppModule {}
