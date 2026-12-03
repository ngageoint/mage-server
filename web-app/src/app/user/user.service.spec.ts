import { TestBed } from '@angular/core/testing';
import { UserService } from './user.service';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideHttpClient, withInterceptorsFromDi } from '@angular/common/http';
import { EventPreference } from 'core-lib-src/user';

describe('User Service Tests', () => {
  let httpTestingController: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
    imports: [],
    providers: [UserService, provideHttpClient(withInterceptorsFromDi()), provideHttpClientTesting()]
});

    httpTestingController = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpTestingController.verify();
  });

  it('should be created', () => {
    const service: UserService = TestBed.inject(UserService);
    expect(service).toBeTruthy();
  });

  describe('createUser', () => {
    it('posts a json body without null and undefined fields', () => {
      const service: UserService = TestBed.inject(UserService);

      let result: any;
      service.createUser({
        username: 'user1',
        displayName: 'User 1',
        email: '',
        phone: undefined,
        roleId: 'role1',
        avatar: null
      }).subscribe(user => result = user);

      const req = httpTestingController.expectOne('/api/users');
      expect(req.request.method).toEqual('POST');
      expect(req.request.detectContentTypeHeader()).toEqual('application/json');
      expect(req.request.body).toEqual({ username: 'user1', displayName: 'User 1', email: '', roleId: 'role1' });
      req.flush({ id: 'user1' });

      expect(result).toEqual({ id: 'user1' });
    });
  });

  describe('updateUser', () => {
    it('puts multipart form data with file content', () => {
      const service: UserService = TestBed.inject(UserService);
      const avatar = new File(['avatar'], 'avatar.png', { type: 'image/png' });

      service.updateUser('user1', { displayName: 'User 1', avatar, icon: null }).subscribe();

      const req = httpTestingController.expectOne('/api/users/user1');
      expect(req.request.method).toEqual('PUT');
      const body = req.request.body as FormData;
      expect(body).toBeInstanceOf(FormData);
      expect(body.get('displayName')).toEqual('User 1');
      expect((body.get('avatar') as File).name).toEqual('avatar.png');
      expect(body.has('icon')).toBeFalse();
      req.flush({ id: 'user1' });
    });
  });

  describe('getEventPreferences', () => {
    it('gets preferences for the given event', () => {
      const service: UserService = TestBed.inject(UserService);
      const eventPreference: EventPreference = { forms: { 1: { fields: { field1: { recentChoices: ['blue'] } } } } };

      let result: EventPreference;
      service.getEventPreferences(1).subscribe(preferences => result = preferences);

      const req = httpTestingController.expectOne('/api/my/preferences/events/1');
      expect(req.request.method).toEqual('GET');
      req.flush(eventPreference);

      expect(result).toEqual(eventPreference);
    });
  });
});
