import { ComponentFixture, TestBed, waitForAsync } from '@angular/core/testing';
import { provideHttpClient, withInterceptorsFromDi } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter, Router } from '@angular/router';
import { of, Subject } from 'rxjs';
import { LandingComponent } from './landing.component';
import { ApiService } from '../api/api.service';
import { Api } from '../api/api.entity';

describe('Landing Component', () => {
  let component: LandingComponent;
  let fixture: ComponentFixture<LandingComponent>;
  let mockApiService: { getApi: jasmine.Spy };

  const mockApi = { authenticationStrategies: {} } as unknown as Api;

  beforeEach(waitForAsync(() => {
    mockApiService = {
      getApi: jasmine.createSpy('getApi').and.returnValue(of(mockApi))
    };

    TestBed.configureTestingModule({
      imports: [LandingComponent],
      providers: [
        provideRouter([]),
        provideHttpClient(withInterceptorsFromDi()),
        provideHttpClientTesting(),
        { provide: ApiService, useValue: mockApiService }
      ]
    }).compileComponents();
  }));

  function createComponent(): void {
    fixture = TestBed.createComponent(LandingComponent);
    component = fixture.componentInstance;
  }

  it('should create', () => {
    createComponent();
    expect(component).toBeTruthy();
  });

  it('requests the api when created', () => {
    createComponent();
    expect(mockApiService.getApi).toHaveBeenCalledTimes(1);
  });

  it('exposes the loaded api', () => {
    createComponent();
    expect(component['api']()).toEqual(mockApi);
  });

  it('is undefined until the api responds', () => {
    const api$ = new Subject<Api>();
    mockApiService.getApi.and.returnValue(api$);

    createComponent();
    expect(component['api']()).toBeUndefined();

    api$.next(mockApi);
    expect(component['api']()).toEqual(mockApi);
  });

  it('navigates home on ingress', () => {
    createComponent();
    const router = TestBed.inject(Router);
    spyOn(router, 'navigate').and.resolveTo(true);

    component.onIngress();

    expect(router.navigate).toHaveBeenCalledWith(['home']);
  });
});