import { ComponentFixture, TestBed } from '@angular/core/testing'
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog'
import { of, throwError } from 'rxjs'
import { AuthenticationConfigurationService } from '../../services/admin-authentication-configuration.service'
import { AuthenticationDeleteComponent } from './admin-authentication-delete.component'

describe('AuthenticationDeleteComponent', () => {
  let fixture: ComponentFixture<AuthenticationDeleteComponent>
  let dialogRef: jasmine.SpyObj<MatDialogRef<AuthenticationDeleteComponent>>
  let service: jasmine.SpyObj<AuthenticationConfigurationService>

  function createComponent(userCount: number): void {
    service.countUsers.and.returnValue(of({ count: userCount }))
    fixture = TestBed.createComponent(AuthenticationDeleteComponent)
    fixture.detectChanges()
  }

  const deleteButton = (): HTMLButtonElement => fixture.nativeElement.querySelector('[data-testid="delete-button"]')

  beforeEach(() => {
    dialogRef = jasmine.createSpyObj('MatDialogRef', ['close'])
    service = jasmine.createSpyObj('AuthenticationConfigurationService', ['countUsers', 'deleteConfiguration'])
    TestBed.configureTestingModule({
      imports: [AuthenticationDeleteComponent],
      providers: [
        { provide: MatDialogRef, useValue: dialogRef },
        { provide: MAT_DIALOG_DATA, useValue: { _id: 'idp1', title: 'Google' } },
        { provide: AuthenticationConfigurationService, useValue: service }
      ]
    })
  })

  it('deletes a strategy that has no users', () => {
    service.deleteConfiguration.and.returnValue(of({}))
    createComponent(0)

    deleteButton().click()

    expect(service.deleteConfiguration).toHaveBeenCalledTimes(1)
    expect(dialogRef.close).toHaveBeenCalledWith('delete')
  })

  it('does not allow deleting a strategy that has users', () => {
    createComponent(2)

    expect(deleteButton().disabled).toBeTrue()
    expect(fixture.nativeElement.textContent).toContain('2 users authenticate with it')
  })

  it('shows the reason when the server refuses to delete the strategy', () => {
    service.deleteConfiguration.and.returnValue(throwError(() => ({ status: 409, error: 'Cannot delete Google' })))
    createComponent(0)

    deleteButton().click()
    fixture.detectChanges()

    expect(dialogRef.close).not.toHaveBeenCalled()
    expect(fixture.nativeElement.textContent).toContain('Cannot delete Google')
    expect(deleteButton().disabled).toBeTrue()
  })

  it('closes with an error for other failures', () => {
    service.deleteConfiguration.and.returnValue(throwError(() => ({ status: 500 })))
    createComponent(0)

    deleteButton().click()

    expect(dialogRef.close).toHaveBeenCalledWith('error')
  })
})
