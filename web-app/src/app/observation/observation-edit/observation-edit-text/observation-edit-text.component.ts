import { Component, input, OnInit } from '@angular/core';
import { ReactiveFormsModule, UntypedFormGroup } from '@angular/forms';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { maxTextLength, textLength } from '../text-length';

interface TextField {
  title: string,
  name: string,
  required: boolean,
  max?: number
}

@Component({
    selector: 'observation-edit-text',
    templateUrl: './observation-edit-text.component.html',
    styleUrls: ['./observation-edit-text.component.scss'],
    imports: [ReactiveFormsModule, MatFormFieldModule, MatInputModule]
})
export class ObservationEditTextComponent implements OnInit {
  formGroup = input.required<UntypedFormGroup>()
  definition = input.required<TextField>()

  readonly textLength = textLength

  ngOnInit(): void {
    const { name, max } = this.definition()
    if (max != null) this.formGroup().get(name)?.addValidators(maxTextLength(max))
  }
}
