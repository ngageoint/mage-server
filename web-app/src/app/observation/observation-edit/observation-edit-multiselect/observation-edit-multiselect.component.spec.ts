import { ComponentFixture, TestBed, waitForAsync } from '@angular/core/testing'
import { ChangeDetectionStrategy, Component, CUSTOM_ELEMENTS_SCHEMA, viewChild } from '@angular/core'

import { ObservationEditMultiselectComponent } from './observation-edit-multiselect.component'
import { MatAutocompleteModule as MatAutocompleteModule } from '@angular/material/autocomplete';
import { MatChipsModule as MatChipsModule, MatChipInputEvent as MatChipInputEvent, MatChipInput as MatChipInput } from '@angular/material/chips';
import { MatFormFieldModule as MatFormFieldModule, MatError as MatError } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule as MatInputModule } from '@angular/material/input';
import { UntypedFormControl, UntypedFormGroup, FormsModule, ReactiveFormsModule, Validators } from '@angular/forms'
import { BrowserAnimationsModule } from '@angular/platform-browser/animations'
import { By } from '@angular/platform-browser'

@Component({
    selector: `host-component`,
    template: `<observation-edit-multiselect [definition]="definition" [formGroup]="formGroup" [recentChoices]="recentChoices"></observation-edit-multiselect>`,
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [ObservationEditMultiselectComponent]
})
class TestHostComponent {
  formGroup = new UntypedFormGroup({
    select: new UntypedFormControl()
  })

  definition: any = {
    name: 'select',
    required: false,
    title: 'Colors',
    maxRecent: 5,
    choices: [{
      title: 'red'
    }, {
      title: 'green'
    }, {
      title: 'blue'
    }]
  }

  recentChoices: string[] = []

  component = viewChild.required(ObservationEditMultiselectComponent)
}

describe('ObservationEditMultiselectComponent', () => {
  let component: ObservationEditMultiselectComponent
  let hostComponent: TestHostComponent
  let fixture: ComponentFixture<TestHostComponent>
  let chipInput: MatChipInput

  beforeEach(waitForAsync(() => {
    TestBed.configureTestingModule({
      imports: [FormsModule, BrowserAnimationsModule, ReactiveFormsModule, MatInputModule, MatAutocompleteModule, MatChipsModule, MatIconModule, MatFormFieldModule, ObservationEditMultiselectComponent, TestHostComponent],
      schemas: [CUSTOM_ELEMENTS_SCHEMA]
    })
      .compileComponents()
  }));


  beforeEach(() => {
    fixture = TestBed.createComponent(TestHostComponent)
    hostComponent = fixture.componentInstance
    fixture.detectChanges();
    component = hostComponent.component()
  })

  it('should create', () => {
    expect(component).toBeTruthy()
  })

  it('should not indicate required', async () => {
    component.definition().required = false

    const control = component.formGroup().get('select')
    control.clearValidators()
    control.updateValueAndValidity()

    fixture.detectChanges()
    await fixture.whenStable()

    expect(control.valid).toBe(true)
    const error = fixture.debugElement.query(By.directive(MatError))
    expect(error).toBeNull()
  })

  it('should indicate required', async () => {
    component.definition().required = true

    const control = component.formGroup().get('select')
    control.setValidators(Validators.required)
    control.updateValueAndValidity()

    fixture.detectChanges()
    await fixture.whenStable()

    expect(control.valid).toBe(false)
  })

  it('should select choice', () => {
    const event: any = {
      option: {
        value: 'red'
      }
    }

    component.selected(event)

    const control = component.formGroup().get('select')
    expect(control.value).toEqual(['red'])
  })

  describe('recent choices', () => {

    it('is empty when no recent choices are given', (done) => {
      component.recentChoices$.subscribe(recent => {
        expect(recent).toEqual([])
        done()
      })
    })

    it('preserves the given order, most recent first, as provided by the server', (done) => {
      const freshFixture = TestBed.createComponent(TestHostComponent)
      const freshHost = freshFixture.componentInstance
      freshHost.recentChoices = ['green', 'blue', 'red']
      freshFixture.detectChanges()

      freshHost.component().recentChoices$.subscribe(recent => {
        expect(recent.map(c => c.title)).toEqual(['green', 'blue', 'red'])
        done()
      })
    })

    it('excludes recent choices that are no longer valid choices for the field', (done) => {
      const freshFixture = TestBed.createComponent(TestHostComponent)
      const freshHost = freshFixture.componentInstance
      freshHost.recentChoices = ['red', 'not-a-real-choice']
      freshFixture.detectChanges()

      freshHost.component().recentChoices$.subscribe(recent => {
        expect(recent.map(c => c.title)).toEqual(['red'])
        done()
      })
    })

    it('ignores stale recent choices when the field no longer has recents enabled', (done) => {
      const freshFixture = TestBed.createComponent(TestHostComponent)
      const freshHost = freshFixture.componentInstance
      freshHost.definition.maxRecent = undefined
      freshHost.recentChoices = ['green', 'blue', 'red']
      freshFixture.detectChanges()

      freshHost.component().recentChoices$.subscribe(recent => {
        expect(recent).toEqual([])
        done()
      })
    })
  })

  it('should add choice', () => {
    const event: MatChipInputEvent = {
      input: null,
      value: 'red',
      chipInput: chipInput
    }
    component.add(event)

    const control = component.formGroup().get('select')
    expect(control.value).toEqual(['red'])
  })

  it('should not add invalid choice', () => {
    const event: MatChipInputEvent = {
      input: null,
      value: 'purple',
      chipInput: chipInput
    }
    component.add(event)

    // expect(component.field.value).toBeUndefined()
    const control = component.formGroup().get('select')
    expect(control.value).toBeNull()
  })

  it('should not add duplicate choice', () => {
    const event: MatChipInputEvent = {
      input: null,
      value: 'red',
      chipInput: chipInput
    }
    component.add(event)
    component.add(event)

    const control = component.formGroup().get('select')
    expect(control.value).toEqual(['red'])
  })

  it('should remove choice', () => {
    const event: MatChipInputEvent = {
      input: null,
      value: 'red',
      chipInput: chipInput
    }
    component.add(event)
    component.remove('red')

    const control = component.formGroup().get('select')
    expect(control.value).toBeNull()
  })

  it('should not change the default choices when removing a choice', () => {
    const defaultChoices = ['red', 'green']
    const control = component.formGroup().get('select')
    control.setValue(defaultChoices)

    component.remove('red')

    expect(control.value).toEqual(['green'])
    expect(defaultChoices).toEqual(['red', 'green'])
  })

  it('should not remove non existing choice', () => {
    const event: MatChipInputEvent = {
      input: null,
      value: 'red',
      chipInput: chipInput
    }
    component.add(event)
    component.remove('blue')

    const control = component.formGroup().get('select')
    expect(control.value).toEqual(['red'])
  })

  it('should show error on invalid and touched', async () => {
    component.definition().required = true

    const control = component.formGroup().get('select')
    control.setValidators(Validators.required)
    control.updateValueAndValidity()
    control.markAsTouched()

    fixture.detectChanges()
    await fixture.whenStable()

    expect(control.valid).toBe(false)
    const error = fixture.debugElement.query(By.directive(MatError))
    expect(error.nativeElement.innerText.trim()).toBe('You must enter a value')
  })

  it('should not show error on invalid if not touched', async () => {
    component.definition().required = true

    const control = component.formGroup().get('select')
    control.setValidators(Validators.required)
    control.updateValueAndValidity()

    fixture.detectChanges()
    await fixture.whenStable()

    expect(control.valid).toBe(false)
    const error = fixture.debugElement.query(By.directive(MatError))
    expect(error).toBeNull()
  })
});
