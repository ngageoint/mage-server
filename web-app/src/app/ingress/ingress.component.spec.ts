import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { IngressComponent } from './ingress.component';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { provideHttpClient, withInterceptorsFromDi } from '@angular/common/http';

describe('Ingress Component', () => {
  let component: IngressComponent;
  let fixture: ComponentFixture<IngressComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [IngressComponent],
      providers: [provideZonelessChangeDetection(), provideHttpClient(withInterceptorsFromDi()), provideHttpClientTesting()]
    }).compileComponents();
  });

  beforeEach(() => {
    fixture = TestBed.createComponent(IngressComponent);
    component = fixture.componentInstance;
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('should start on Signin', () => {
    expect(component.ingress().state).toBe(component.IngressState.Signin);
  });

  it('should go to Initialize when the api input is initial', async () => {
    const titles: string[] = [];
    component.title.subscribe(t => titles.push(t));

    fixture.componentRef.setInput('api', { initial: true });
    await fixture.whenStable();

    expect(component.ingress().state).toBe(component.IngressState.Initialize);
    expect(titles).toEqual(['Initialize Mage']);
  });

  it('should go to Signin on cancel', () => {
    component.onCreated({ reason: 'cancel' });

    expect(component.ingress().state).toBe(component.IngressState.Signin);
  });

  it('should go to InactiveAccount when the account is not active', () => {
    component.onCreated({ reason: 'signup', user: { active: false, enabled: true } as any });

    expect(component.ingress().state).toBe(component.IngressState.InactiveAccount);
  });

  it('should go to DisabledAccount when the account is active but not enabled', () => {
    component.onCreated({ reason: 'signup', user: { active: true, enabled: false } as any });

    expect(component.ingress().state).toBe(component.IngressState.DisabledAccount);
  });

  it('should go to ActiveAccount when the account is active and enabled', () => {
    component.onCreated({ reason: 'signup', user: { active: true, enabled: true } as any });

    expect(component.ingress().state).toBe(component.IngressState.ActiveAccount);
  });
});
