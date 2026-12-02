import 'reflect-metadata';
import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module';
async function bootstrap() {
  const app = await NestFactory.create(AppModule, { abortOnError: false });
  app.setGlobalPrefix('');
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true }));
  const swagger = new DocumentBuilder().setTitle('Wallet Service API').setDescription('Wallet balances are stored in integer paise. Financial POST operations require globally unique Idempotency-Key values; same-key retries return the original result. Wallet access is owner-restricted.').setVersion('1.0').addBearerAuth().build();
  SwaggerModule.setup('api-docs', app, SwaggerModule.createDocument(app, swagger));
  app.enableShutdownHooks(['SIGINT', 'SIGTERM']);
  await app.listen(Number(process.env.PORT || 3000));
}
void bootstrap();
