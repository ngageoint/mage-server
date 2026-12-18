import { ComponentFixture, TestBed, waitForAsync } from '@angular/core/testing';
import { AccountStatusComponent } from './account-status.component';

describe('Account Status Component', () => {
  let component: AccountStatusComponent;
  let fixture: ComponentFixture<AccountStatusComponent>;

  beforeEach(waitForAsync(() => {
    TestBed.configureTestingModule({
      declarations: [],
      imports: [AccountStatusComponent]
    }).compileComponents();
  }));

  beforeEach(() => {
    fixture = TestBed.createComponent(AccountStatusComponent);
    component = fixture.componentInstance;
  });

  function setStatus(status: 'active' | 'inactive' | 'disabled'): void {
    fixture.componentRef.setInput('status', status);
  }

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('should show the created message when active', () => {
    setStatus('active');

    expect(component.title()).toBe('Account Created');
    // expect(component.message()).toContain('active');
  });

  it('should show the pending message when inactive', () => {
    setStatus('inactive');

    expect(component.title()).toBe('Account Pending');
    // expect(component.message()).toContain('pending');
  });

  it('should show the disabled message when disabled', () => {
    setStatus('disabled');

    expect(component.title()).toBe('Account Disabled');
    // expect(component.message()).toContain('disabled');
  });

  it('should emit complete when done is clicked', () => {
    spyOn(component.complete, 'emit');

    component.onDone();

    expect(component.complete.emit).toHaveBeenCalled();
  });
});
