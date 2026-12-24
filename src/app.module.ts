import { ApolloServerPluginLandingPageLocalDefault } from '@apollo/server/plugin/landingPage/default';
import { ApolloDriver, ApolloDriverConfig } from '@nestjs/apollo';
import { Module } from '@nestjs/common';
import { GraphQLModule } from '@nestjs/graphql';
import { AppResolver } from './app.resolver.js';
import { HealthController } from './health/health.controller.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { WalletModule } from './wallet/wallet.module.js';

@Module({
  imports: [
    GraphQLModule.forRoot<ApolloDriverConfig>({
      driver: ApolloDriver,
      autoSchemaFile: true,
      playground: false,
      introspection: process.env.GRAPHQL_INTROSPECTION === 'true',
      plugins: [ApolloServerPluginLandingPageLocalDefault()],
    }),
    PrismaModule,
    WalletModule,
  ],
  controllers: [HealthController],
  providers: [AppResolver],
})
export class AppModule {}
