import {
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { CodeChallengeMethod, OAuth2Client } from 'google-auth-library';
import { randomBytes } from 'node:crypto';
import type { Env } from '../config/env.schema.js';
import { DriveClient } from './drive-client.js';
import { DRIVE_SCOPE } from './drive.constants.js';
import type { OauthCallback } from './drive.schemas.js';
import { DriveRepository } from './repository/drive.repository.js';
import { decryptToken, encryptToken } from './token-cipher.js';

const CONSENT_TTL_MS = 10 * 60_000;

/**
 * Google sign-in for Drive: the account owner grants read-only access at runtime (OAuth 2.0 authorization
 * code flow with PKCE and a one-time state); the refresh token is stored encrypted and can be revoked.
 */
@Injectable()
export class DriveAuthService {
  private readonly logger = new Logger(DriveAuthService.name);
  private readonly tokenKey: Buffer;

  constructor(
    private readonly drive: DriveRepository,
    private readonly config: ConfigService<Env, true>,
  ) {
    this.tokenKey = config.get('DRIVE_TOKEN_KEY', { infer: true });
  }

  /** The Google consent URL; the browser is sent there and comes back to the callback. */
  async authorizationUrl(): Promise<string> {
    const client = this.oauthClient();
    const { codeVerifier, codeChallenge } =
      await client.generateCodeVerifierAsync();
    const state = randomBytes(32).toString('base64url');
    await this.drive.saveState(
      state,
      codeVerifier,
      new Date(Date.now() + CONSENT_TTL_MS),
    );
    return client.generateAuthUrl({
      access_type: 'offline',
      prompt: 'consent',
      scope: [DRIVE_SCOPE],
      state,
      code_challenge: codeChallenge,
      code_challenge_method: CodeChallengeMethod.S256,
    });
  }

  /** Exchanges the code, checks the granted scope, and stores the connection for that Google account. */
  async completeAuthorization(callback: OauthCallback) {
    if ('error' in callback)
      throw new ForbiddenException(
        `Google sign-in was not completed: ${callback.error}`,
      );
    const codeVerifier = await this.drive.consumeState(callback.state);
    if (!codeVerifier)
      throw new ForbiddenException(
        'Sign-in link expired or already used; start again',
      );

    const client = this.oauthClient();
    const { tokens } = await client
      .getToken({ code: callback.code, codeVerifier })
      .catch(() => {
        throw new ForbiddenException(
          'Google rejected the sign-in code; start again',
        );
      });
    if (!tokens.scope?.split(' ').includes(DRIVE_SCOPE)) {
      throw new ForbiddenException(
        'Read access to Google Drive was not granted',
      );
    }
    if (!tokens.refresh_token)
      throw new ForbiddenException(
        'Google returned no refresh token; start again',
      );

    client.setCredentials(tokens);
    const email = await new DriveClient(client).accountEmail();
    const connection = await this.drive.upsertConnection(
      email,
      encryptToken(tokens.refresh_token, this.tokenKey),
    );
    return { connectionId: connection.id, email: connection.googleEmail };
  }

  /** A Drive client acting as the connected account; access tokens are refreshed as needed. */
  async client(connectionId: string): Promise<DriveClient> {
    const connection = await this.drive.findConnection(connectionId);
    if (!connection) throw new NotFoundException('Drive connection not found');
    const client = this.oauthClient();
    client.setCredentials({
      refresh_token: decryptToken(
        connection.refreshTokenEncrypted,
        this.tokenKey,
      ),
    });
    return new DriveClient(client);
  }

  /** Revokes the grant at Google, then forgets the token. Import history is kept. */
  async disconnect(connectionId: string): Promise<void> {
    const connection = await this.drive.deleteConnection(connectionId);
    if (!connection) throw new NotFoundException('Drive connection not found');
    await this.oauthClient()
      .revokeToken(
        decryptToken(connection.refreshTokenEncrypted, this.tokenKey),
      )
      .catch((error: unknown) =>
        this.logger.warn('Token revocation failed', {
          connectionId,
          error: String(error),
        }),
      );
  }

  private oauthClient(): OAuth2Client {
    return new OAuth2Client({
      clientId: this.config.get('GOOGLE_OAUTH_CLIENT_ID', { infer: true }),
      clientSecret: this.config.get('GOOGLE_OAUTH_CLIENT_SECRET', {
        infer: true,
      }),
      redirectUri: this.config.get('GOOGLE_OAUTH_REDIRECT_URI', {
        infer: true,
      }),
    });
  }
}
