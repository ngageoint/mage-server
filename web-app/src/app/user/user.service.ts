import { HttpClient, HttpContext, HttpEvent, HttpParams } from '@angular/common/http';
import { Injectable } from '@angular/core';
import { Observable, tap } from 'rxjs';
import { BYPASS_TOKEN, SUPPRESS_AUTH_DIALOG } from '../http/token.interceptor';
import { EventPreference, User } from 'core-lib-src/user';
import { SessionService } from 'mage-web-app/http/session.service';
import { IdpSigninResult } from '../entities/authentication/authentication';

@Injectable({
  providedIn: 'root'
})
export class UserService {

  constructor(
    private httpClient: HttpClient,
    private sessionService: SessionService
  ) {}

  signup(username: string): Observable<any> {
    return this.httpClient.post<any>(
      '/api/users/signups',
      {
        username
      },
      {
        context: new HttpContext().set(BYPASS_TOKEN, true)
      }
    );
  }

  signupVerify(data: any, token: string): Observable<any> {
    return this.httpClient.post<any>('/api/users/signups/verifications', data, {
      headers: {
        Authorization: `Bearer ${token}`
      },
      context: new HttpContext().set(BYPASS_TOKEN, true)
    });
  }

  signin(
    username: string,
    password: string
  ): Observable<{ user: User; token: string }> {
    return this.httpClient.post<any>('/auth/local/signin', {
      username,
      password,
      appVersion: 'Web Client'
    });
  }

  idpSignin(strategy: string): Observable<IdpSigninResult> {
    return new Observable<IdpSigninResult>(subscriber => {
      const url = '/auth/' + strategy + '/signin';
      const width = 480;
      const height = 680;
      const left = Math.round(window.screenX + (window.outerWidth - width) / 2);
      const top = Math.round(window.screenY + (window.outerHeight - height) / 2);
      const popup = window.open(url, 'mage-idp-signin', `popup,width=${width},height=${height},left=${left},top=${top}`);

      if (!popup) {
        subscriber.next({ status: 'popupBlocked' });
        subscriber.complete();
        return;
      }

      const channel = new BroadcastChannel('mage-idp-signin');
      channel.addEventListener('message', (event: MessageEvent<{ user?: User; token?: string }>) => {
        const { user, token } = event.data ?? {};
        if (user && token) {
          subscriber.next({ status: 'authenticated', user, token });
        } else if (user) {
          subscriber.next({ status: 'unauthorized', user });
        } else {
          subscriber.next({ status: 'failed' });
        }
        popup.close();
        subscriber.complete();
      });

      return () => channel.close();
    });
  }

  ldapSignin(username: string, password: string): Observable<any> {
    return this.httpClient.post<any>(
      '/auth/ldap/signin',
      {
        username,
        password,
        appVersion: 'Web Client'
      },
      {
        context: new HttpContext().set(BYPASS_TOKEN, true)
      }
    );
  }

  authorize(
    token: string,
    deviceId: string | null
  ): Observable<{ user: User; token: string }> {
    return this.httpClient
      .post<{ user: User; token: string }>(
        '/auth/token?createDevice=false',
        {
          uid: deviceId,
          appVersion: 'Web Client'
        },
        {
          headers: { Authorization: `Bearer ${token}` }
        }
      )
      .pipe(
        tap((response: any) => {
          this.sessionService.setToken(response?.token);
          this.sessionService.setUser(response?.user);
        })
      );
  }

  getMyself(options?: { suppressAuthDialog?: boolean }): Observable<any> {
    return this.httpClient.get<any>('/api/users/myself', {
      context: new HttpContext().set(SUPPRESS_AUTH_DIALOG, options?.suppressAuthDialog ?? false)
    }).pipe(
      tap((user: any) => {
        this.sessionService.setUser(user);
      })
    );
  }

  getUser(id: string, options?: any) {
    options = options || {};
    const parameters: any = {};
    if (options.populate) {
      parameters.populate = options.populate;
    }

    return this.httpClient.get<any>(`/api/users/${id}`, { params: parameters });
  }

  getAllUsers(options: any = {}): Observable<any> {
    const params = new HttpParams({
      fromObject: {
        page_size: options.pageSize ?? 10,
        page: options.pageIndex ?? 0,
        term: options.term ?? '',
        total: options.includeTotalCount !== false ? 'true' : 'false',
        ...(typeof options.active === 'boolean' && { active: options.active }),
        ...(typeof options.enabled === 'boolean' && {
          enabled: options.enabled
        })
      }
    });

    return this.httpClient.get('/api/next-users/search', { params });
  }

  /**
   * TODO: types
   */
  createUser(user: any): Observable<any> {
    // the server treats absent optional fields as valid, but not null
    const body = Object.fromEntries(
      Object.entries(user).filter(([, value]) => value !== null && value !== undefined)
    );
    return this.httpClient.post<any>('/api/users', body);
  }

  updateUser(id: string, user: any): Observable<any> {
    // multipart/form-data supports the avatar and icon file uploads
    const formData = new FormData();
    Object.keys(user).forEach((k) => {
      if (user[k] !== null && user[k] !== undefined) {
        formData.append(k, user[k]);
      }
    });

    return this.httpClient.put<any>(`/api/users/${id}`, formData);
  }

  deleteUser(userId: string): Observable<void> {
    return this.httpClient.delete<void>(`/api/users/${userId}`);
  }

  getRoles(): Observable<any[]> {
    return this.httpClient.get<any[]>('/api/roles');
  }

  updateUserPassword(userId: string, auth: any): Observable<any> {
    return this.httpClient.put(`/api/users/${userId}/password`, auth, { responseType: 'text' });
  }

  addRecentEvent(event: any): Observable<any> {
    return this.httpClient.post<any>(
      `/api/users/${this.sessionService.user.id}/events/${event.id}/recent`,
      {}
    );
  }

  getRecentEventId() {
    const recentEventIds = this.sessionService.user?.recentEventIds
    return recentEventIds?.length > 0 ? recentEventIds[0] : null
  }

  getEventPreferences(eventId: number): Observable<EventPreference> {
    return this.httpClient.get<EventPreference>(`/api/my/preferences/events/${eventId}`)
  }

  logout(): Observable<string> {
    return this.httpClient
      .post('/api/logout', null, { responseType: 'text' })
      .pipe(
        tap(() => {
          this.sessionService.clearSession()
        })
      )
  }

  saveProfile(user: any): Observable<HttpEvent<any>> {
    const formData = new FormData();
    for (const property in user) {
      if (user[property] != null) {
        formData.append(property, user[property]);
      }
    }

    return this.httpClient.put<any>('/api/users/myself', formData, {
      reportProgress: true,
      observe: 'events'
    });
  }

  updatePassword(password: string, newPassword): Observable<any> {
    return this.httpClient.put(`/api/users/myself/password`, {
      username: this.sessionService.user?.username,
      password: password,
      newPassword: newPassword,
      newPasswordConfirm: newPassword
    }, {
      context: new HttpContext().set(BYPASS_TOKEN, true),
      responseType: 'text'
    })
  }
}
