import 'dotenv/config';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  app.enableShutdownHooks();

  const port = Number(process.env.PORT ?? 3917);
  await app.listen(port, '0.0.0.0');
  Logger.log(
    `Wallet GraphQL API listening on http://localhost:${port}/graphql`,
    'Bootstrap',
  );
}

await bootstrap();
