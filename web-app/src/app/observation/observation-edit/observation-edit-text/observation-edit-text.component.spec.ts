import { ChangeDetectionStrategy, Component, viewChild } from '@angular/core';
import { ComponentFixture, TestBed, waitForAsync } from '@angular/core/testing';
import { UntypedFormControl, UntypedFormGroup, FormsModule, ReactiveFormsModule } from '@angular/forms';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';

import { ObservationEditTextComponent } from './observation-edit-text.component';
import { testRequiredFieldValidation } from '../observation-edit-field-validation.spec';

@Component({
    selector: `host-component`,
    template: `<observation-edit-text [definition]="definition" [formGroup]="formGroup"></observation-edit-text>`,
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [ObservationEditTextComponent]
})
class TestHostComponent {
  formGroup = new UntypedFormGroup({
    text: new UntypedFormControl('')
  })

  definition: any = {
    name: 'text',
    title: 'Text Field'
  }

  component = viewChild.required(ObservationEditTextComponent)
}

describe('ObservationEditTextComponent', () => {
  let component: ObservationEditTextComponent
  let hostComponent: TestHostComponent
  let fixture: ComponentFixture<TestHostComponent>

  beforeEach(waitForAsync(() => {
    TestBed.configureTestingModule({
      imports: [FormsModule, ReactiveFormsModule, MatFormFieldModule, MatInputModule, NoopAnimationsModule, ObservationEditTextComponent, TestHostComponent]
    })
    .compileComponents()
  }))

  beforeEach(() => {
    fixture = TestBed.createComponent(TestHostComponent)
    hostComponent = fixture.componentInstance
    fixture.detectChanges();
    component = hostComponent.component()
  })

  it('should create', () => {
    expect(component).toBeTruthy()
  })

  testRequiredFieldValidation(() => component, () => fixture, 'text')

  it('should not show a character count without a maximum length', () => {
    expect(fixture.nativeElement.querySelector('mat-hint')).toBeNull()
  })

  describe('with a maximum length', () => {
    const enter = (value: string) => {
      const element = fixture.nativeElement.querySelector('input')
      element.value = value
      element.dispatchEvent(new Event('input'))
      fixture.detectChanges()
    }
    const hint = () => fixture.nativeElement.querySelector('.mat-mdc-form-field-subscript-wrapper mat-hint')

    beforeEach(() => {
      fixture = TestBed.createComponent(TestHostComponent)
      hostComponent = fixture.componentInstance
      hostComponent.definition = { ...hostComponent.definition, required: true, max: 5 }
      fixture.detectChanges()
    })

    it('should update the count as the user types', () => {
      expect(hint().innerText.trim()).toBe('0 / 5')

      enter('abc')

      expect(hint().innerText.trim()).toBe('3 / 5')
    })

    it('should accept an entry of exactly the maximum length', () => {
      enter('abcde')

      expect(hint().innerText.trim()).toBe('5 / 5')
      expect(hostComponent.formGroup.get('text').valid).toBe(true)
    })

    it('should not count leading and trailing whitespace, like the server', () => {
      enter(' ab cd  ')

      expect(hint().innerText.trim()).toBe('5 / 5')
      expect(hostComponent.formGroup.get('text').valid).toBe(true)
    })

    it('should flag an entry over the maximum length before the field is touched', () => {
      enter('abcdefg')

      expect(hint().innerText.trim()).toBe('7 / 5')
      expect(hint().classList).toContain('over-limit')
      expect(hostComponent.formGroup.get('text').hasError('maxlength')).toBe(true)
    })

    const blur = () => {
      fixture.nativeElement.querySelector('input').dispatchEvent(new Event('blur'))
      fixture.detectChanges()
    }
    const error = () => fixture.nativeElement.querySelector('.mat-mdc-form-field-subscript-wrapper mat-error')
    const textPosition = (element: Element) => {
      const range = document.createRange()
      range.selectNodeContents(element)
      return range.getBoundingClientRect()
    }

    it('should keep the same count element when going over the maximum length in a touched field', () => {
      enter('abcde')
      blur()
      const count = hint()

      enter('abcdefg')

      expect(hint()).toBe(count)
      expect(count.innerText.trim()).toBe('7 / 5')
      expect(count.classList).toContain('over-limit')
      expect(error()).toBeNull()
    })

    it('should keep the count in place beside the required message', () => {
      const before = textPosition(hint())

      blur()

      const count = error().querySelector('.count')
      expect(error().innerText).toContain('You must enter a value')
      expect(count.innerText.trim()).toBe('0 / 5')
      expect(count.classList).not.toContain('over-limit')
      expect(textPosition(count).right).toBeCloseTo(before.right, 0)
      expect(textPosition(count).top).toBeCloseTo(before.top, 0)
    })

    it('should still require a value', () => {
      expect(hostComponent.formGroup.get('text').hasError('required')).toBe(true)
    })
  })
});
