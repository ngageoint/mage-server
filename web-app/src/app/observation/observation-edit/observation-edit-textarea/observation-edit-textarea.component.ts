import { Component, input, OnInit } from '@angular/core';
import { ReactiveFormsModule, UntypedFormGroup } from '@angular/forms';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { maxTextLength, textLength } from '../text-length';

interface TextareaField {
  title: string,
  name: string,
  required: boolean,
  max?: number
}

@Component({
    selector: 'observation-edit-textarea',
    templateUrl: './observation-edit-textarea.component.html',
    styleUrls: ['./observation-edit-textarea.component.scss'],
    imports: [ReactiveFormsModule, MatFormFieldModule, MatInputModule]
})
export class ObservationEditTextareaComponent implements OnInit {
  formGroup = input.required<UntypedFormGroup>()
  definition = input.required<TextareaField>()

  readonly textLength = textLength

  ngOnInit(): void {
    const { name, max } = this.definition()
    if (max != null) this.formGroup().get(name)?.addValidators(maxTextLength(max))
  }
}
